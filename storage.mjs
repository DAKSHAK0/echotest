// Store immutable suites and runs separately. A single transaction changes the
// manifest and its records, so a quota error leaves the previous snapshot intact.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const key = (s) => (s.id ? "id:" + s.id : "name:" + s.name);
const conflict = (what = "the same scenario") =>
  Object.assign(
    new Error(
      "Another tab changed " + what + ". Export your edits before reloading.",
    ),
    { name: "ConflictError" },
  );
export function mergeSuites(base, ours, theirs) {
  if (same(ours, base) || same(ours, theirs)) return theirs;
  if (same(theirs, base)) return ours;
  const map = (rows) => new Map(rows.map((s) => [key(s), s]));
  const before = map(base),
    local = map(ours),
    merged = map(theirs);
  for (const id of new Set([...before.keys(), ...local.keys()])) {
    const old = before.get(id),
      next = local.get(id),
      remote = merged.get(id);
    if (same(old, next)) continue;
    if (!same(old, remote) && !same(next, remote)) throw conflict();
    if (next) merged.set(id, next);
    else merged.delete(id);
  }
  const result = [...merged.values()];
  if (
    !result.length ||
    result.length > 100 ||
    new Set(result.map((s) => s.name)).size !== result.length
  )
    throw conflict("the suite");
  return result;
}
// A deletion only applies to runs known to that tab. Never resurrect cleared runs.
export function mergeHistory(before, local, remote) {
  const base = new Set(before),
    keep = new Set(local);
  return [
    ...local.filter((id) => !base.has(id)),
    ...remote.filter((id) => !base.has(id) || keep.has(id)),
  ].slice(0, 100);
}
function request(q) {
  return new Promise((resolve, reject) => {
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
}
const newKey = (prefix) =>
  prefix + Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
const snapshot = (suite, revision) => ({
  key: newKey("suite:"),
  revision,
  date: new Date().toISOString(),
  count: suite.length,
});
const initial = () => ({ revision: 0, backups: [], keys: [] });
export async function openStorage() {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("echotest", 2);
    let blocked = false;
    req.onblocked = () => {
      blocked = true;
      reject(Error("Close older EchoTest tabs and reload."));
    };
    req.onupgradeneeded = (e) => {
      if (!e.oldVersion) {
        req.result.createObjectStore("local");
        return;
      }
      const store = req.transaction.objectStore("local");
      const get = store.get("workspace");
      get.onsuccess = () => {
        if (!get.result) return;
        const { suite, runs } = get.result;
        const doc = initial();
        doc.revision = 1;
        doc.current = snapshot(suite, 1);
        store.put(suite, doc.current.key);
        for (const run of runs) {
          const id = newKey("run:");
          doc.keys.push(id);
          store.put(run, id);
        }
        store.put(doc, "workspace");
      };
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => (blocked ? req.result.close() : resolve(req.result));
  });
  let base = { suite: [], keys: [] };
  let queue = Promise.resolve();
  const runIds = new WeakMap();
  const listeners = new Set();
  const notify = (message) => listeners.forEach((fn) => fn(message));
  let channel;
  try {
    channel = new BroadcastChannel("echotest:workspace");
    channel.onmessage = () =>
      notify("Another tab saved changes. Reload to see the latest workspace.");
  } catch {
    /* A browser may restrict communication between local files. */
  }
  const close = () => {
    channel?.close();
    db.close();
    listeners.clear();
  };
  db.onversionchange = () => {
    notify("Storage updated. Reload to continue.");
    close();
  };
  const runId = (run) => {
    if (!runIds.has(run)) runIds.set(run, newKey("run:"));
    return runIds.get(run);
  };
  async function transact(mode, fn) {
    const tx = db.transaction("local", mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () =>
        reject(tx.error || Error("Storage transaction aborted."));
    });
    const store = tx.objectStore("local");
    try {
      const doc = (await request(store.get("workspace"))) ?? initial();
      const result = await fn(store, doc);
      if (mode === "readwrite") store.put(doc, "workspace");
      await done;
      return result;
    } catch (e) {
      try {
        tx.abort();
      } catch {}
      await done.catch(() => {});
      if (
        e.name === "QuotaExceededError" ||
        tx.error?.name === "QuotaExceededError"
      )
        throw Error(
          "Storage full. Export changes and remove old backups or runs.",
        );
      throw e;
    }
  }
  // Capture each submitted edit before awaiting previous writes. Only advance
  // the merge baseline after commit, keeping this tab's actual view as the base.
  function schedule(fn) {
    const task = queue.then(fn);
    queue = task.catch(() => {});
    return task;
  }
  async function load(store, doc) {
    if (!doc.current) return;
    const [suite, ...runs] = await Promise.all(
      [doc.current.key, ...doc.keys].map((id) => request(store.get(id))),
    );
    if (!suite || runs.some((r) => !r))
      throw Error("Workspace records missing.");
    runs.forEach((r, i) => runIds.set(r, doc.keys[i]));
    return { suite, runs };
  }
  function changed() {
    channel?.postMessage("saved");
    globalThis.navigator?.storage
      ?.estimate?.()
      .then(({ quota, usage }) => {
        if (quota && usage >= quota * 0.8)
          notify(
            "Storage nearly full. Export data and remove old backups or runs.",
          );
      })
      .catch(() => {});
  }
  function replaceSuite(store, doc, suite) {
    if (doc.current) doc.backups.unshift(doc.current);
    while (doc.backups.length > 5) store.delete(doc.backups.pop().key);
    doc.current = snapshot(suite, doc.revision);
    store.put(suite, doc.current.key);
  }
  function adopt(data) {
    base = {
      suite: structuredClone(data?.suite || []),
      keys: (data?.runs || []).map(runId),
    };
  }
  return {
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    close,
    read: (fallback) =>
      schedule(async () => {
        const data = await transact("readonly", load);
        adopt(data || fallback);
        return data;
      }),
    write({ suite, runs }) {
      const local = structuredClone(suite);
      const keys = runs.map(runId);
      return schedule(async () => {
        const result = await transact("readwrite", async (store, doc) => {
          const remote = doc.current
            ? await request(store.get(doc.current.key))
            : base.suite;
          const merged = mergeSuites(base.suite, local, remote);
          const history = mergeHistory(base.keys, keys, doc.keys);
          doc.revision++;
          if (!doc.current || !same(merged, remote))
            replaceSuite(store, doc, merged);
          for (const id of doc.keys)
            if (!history.includes(id)) store.delete(id);
          for (const id of history)
            if (!doc.keys.includes(id)) store.put(runs[keys.indexOf(id)], id);
          doc.keys = history;
          return {
            revision: doc.revision,
            merged: !same(merged, local) || !same(history, keys),
          };
        });
        base = { suite: local, keys };
        changed();
        return result;
      });
    },
    backups: () =>
      schedule(() =>
        transact("readonly", (_, doc) =>
          doc.backups.map(({ revision, date, count }) => ({
            revision,
            date,
            count,
          })),
        ),
      ),
    clearBackups: () =>
      schedule(async () => {
        await transact("readwrite", (store, doc) => {
          doc.backups.forEach((b) => store.delete(b.key));
          doc.backups = [];
        });
        changed();
      }),
    restore: (revision) =>
      schedule(async () => {
        const data = await transact("readwrite", async (store, doc) => {
          const chosen = doc.backups.find((b) => b.revision === revision);
          if (!chosen)
            throw Error("Backup unavailable. Refresh the backup list.");
          if (!same(await request(store.get(doc.current.key)), base.suite))
            throw conflict("the suite");
          const suite = await request(store.get(chosen.key));
          if (!suite) throw Error("Backup unavailable.");
          doc.revision++;
          replaceSuite(store, doc, suite);
          return load(store, doc);
        });
        adopt(data);
        changed();
        return data;
      }),
  };
}
