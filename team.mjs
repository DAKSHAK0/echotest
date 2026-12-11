import { validate } from "./engine.mjs";

const expect = (ok) => {
  if (!ok) throw Error("Invalid EchoTest data.");
};
function text(value, limit = 100000) {
  expect(typeof value === "string" && value.length <= limit);
  return value;
}
function number(value) {
  expect(Number.isFinite(value) && value >= 0);
  return value;
}
function list(value, limit) {
  expect(Array.isArray(value) && value.length <= limit);
  return value;
}
function pick(value, fields) {
  expect(value && typeof value === "object" && !Array.isArray(value));
  return Object.fromEntries(
    fields.filter((k) => Object.hasOwn(value, k)).map((k) => [k, value[k]]),
  );
}

// Only share suite and report data. Never copy connection settings or other metadata.
export function sharedSuite(value) {
  const suite = list(value, 100).map((s) => {
    const clean = pick(s, [
      "id",
      "name",
      "language",
      "personality",
      "limit",
      "turns",
      "include",
      "exclude",
      "audio",
      "assertions",
      "reference",
      "maxWer",
    ]);
    if (clean.personality !== undefined) text(clean.personality, 5000);
    if (clean.assertions !== undefined)
      clean.assertions = list(clean.assertions, 100).map((a) =>
        pick(a, ["type", "negate", "value", "prefix", "tolerance", "path"]),
      );
    return clean;
  });
  return validate(suite);
}
function result(value, scenario) {
  const r = pick(value, [
    "status",
    "error",
    "transcript",
    "wer",
    "costUsd",
    "attempts",
  ]);
  expect(["Passed", "Failed", "Error"].includes(r.status));
  for (const k of ["error", "transcript"]) if (r[k] != null) text(r[k]);
  for (const k of ["wer", "costUsd", "attempts"])
    if (r[k] != null) number(r[k]);
  r.messages = list(value.messages, 40).map((m) => {
    expect(["assistant", "user"].includes(m?.role));
    return { role: m.role, content: text(m.content) };
  });
  r.checks = list(value.checks, 500).map((c) => {
    expect(typeof c?.ok === "boolean");
    return { label: text(c.label), ok: c.ok };
  });
  r.times = list(value.times, 20).map(number);
  if (value.priorAttempts !== undefined)
    r.priorAttempts = list(value.priorAttempts, 20).map((old) => {
      expect(["Error", "Failed"].includes(old?.status));
      const attempt = {
        status: old.status,
        times: list(old.times, 20).map(number),
      };
      if (old.error != null) attempt.error = text(old.error);
      if (old.costUsd != null) attempt.costUsd = number(old.costUsd);
      return attempt;
    });
  r.scenario = scenario;
  return r;
}
export function validateRun(run) {
  const rows = list(run?.results, 100);
  const scenarios = sharedSuite(rows.map((r) => r.scenario));
  const out = {
    name: text(run.name ?? "Imported run", 300),
    date: run.date == null ? null : text(run.date, 64),
    demo: run.demo === true,
  };
  if (out.date !== null) expect(Number.isFinite(Date.parse(out.date)));
  out.results = rows.map((r, i) => result(r, scenarios[i]));
  return out;
}
export function teamPayload(kind, value) {
  if (kind === "suite") return sharedSuite(value);
  if (kind === "report") return validateRun(value);
  throw Error("Unknown item type.");
}

// Build all shared content as text nodes, including names and discussion notes.
const localRevisions = new Map();
export function openTeam({ suite, runs, onSuite, onRun }) {
  function node(tag, label = "", parent = dialog) {
    const el = document.createElement(tag);
    el.textContent = label;
    parent.append(el);
    return el;
  }
  const dialog = node("dialog", "", document.body);
  dialog.className = "echo-team";
  dialog.setAttribute("aria-label", "Team workspace");
  const header = node("div");
  header.className = "et-actions";
  node("h2", "Team workspace", header);
  const close = node("button", "Close", header);
  close.onclick = () => dialog.close();
  const feedback = node("p");
  feedback.setAttribute("role", "status");
  const content = node("div");
  dialog.showModal();
  const controller = new AbortController();
  let token = "";
  dialog.onclose = () => {
    controller.abort();
    token = "";
    dialog.remove();
  };
  const drafts = new Map();
  async function api(path = "", method = "GET", data, version) {
    const res = await fetch("/api/team" + path, {
      method,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(data ? { "Content-Type": "application/json" } : {}),
        ...(version ? { "If-Match": '"' + version + '"' } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    const response = await res.json();
    if (!res.ok) throw Error(response.error || "Team service unavailable.");
    return response;
  }
  async function perform(task) {
    if (content.inert) return;
    feedback.textContent = "Working…";
    content.inert = true;
    try {
      await task();
    } catch (err) {
      feedback.textContent = err.message;
      dialog.scrollTop = 0;
    } finally {
      content.inert = false;
    }
  }
  function button(parent, label, task) {
    const b = node("button", label, parent);
    b.onclick = () => perform(task);
    return b;
  }
  async function login() {
    token = "";
    content.replaceChildren();
    feedback.textContent = "Checking team server…";
    try {
      if (
        !["https:", "http:"].includes(location.protocol) ||
        (location.protocol === "http:" &&
          !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname))
      )
        throw Error();
      const ready = await api("/ready");
      expect(ready.service === "EchoTest Team");
    } catch {
      feedback.textContent = "This copy is running without a team server.";
      node(
        "p",
        "To share suites and reports privately, run the following from the EchoTest project directory with Node.js 22 or newer.",
        content,
      );
      node("pre", "node team-server.mjs Alice Bob", content);
      node(
        "p",
        "Open http://127.0.0.1:3211/ and select Team. Your terminal prints a private token for each member. Use the same server for every teammate. See TEAM.md for remote access.",
        content,
      );
      return;
    }
    feedback.textContent =
      "Sign in to " +
      location.host +
      ". Your token is kept only while this dialog is open.";
    const input = node(
      "input",
      "",
      node("label", "Personal team token", content),
    );
    input.type = "password";
    input.autocomplete = "off";
    const connect = button(content, "Connect", async () => {
      token = input.value.trim();
      if (!token) throw Error("Enter a team token.");
      await refresh();
    });
    connect.className = "primary";
    input.onkeydown = (e) => {
      if (e.key === "Enter") connect.click();
    };
  }
  async function refresh() {
    const { author, items } = await api();
    const page = document.createDocumentFragment();
    const toolbar = node("div", "", page);
    toolbar.className = "et-actions";
    node("strong", text(author, 60), toolbar);
    button(toolbar, "Refresh", refresh);
    button(toolbar, "Sign out", () => {
      drafts.clear();
      return login();
    });
    const box = node("section", "", page);
    node("h3", "Share a snapshot", box);
    node(
      "p",
      "All teammates can read shared prompts, transcripts and clips. Review sensitive data first.",
      box,
    );
    const select = node("select", "", node("label", "Source", box));
    node("option", "Current suite · " + suite.length + " tests", select);
    runs.forEach((r) =>
      node(
        "option",
        r.name +
          " · " +
          (r.date ? new Date(r.date).toLocaleString() : "Sample report"),
        select,
      ),
    );
    const input = node("input", "", node("label", "Snapshot title", box));
    input.maxLength = 100;
    button(box, "Share with team", async () => {
      if (!input.value.trim()) throw Error("Add a title.");
      const index = select.selectedIndex;
      const kind = index ? "report" : "suite";
      await api("", "POST", {
        name: input.value,
        kind,
        data: teamPayload(kind, index ? runs[index - 1] : suite),
      });
      await refresh();
    }).className = "primary";
    node("h3", "Shared items · " + list(items, 100).length, page);
    for (const item of items) {
      const { id, name, kind, version, notes } = item;
      expect(
        typeof id === "string" &&
          /^[\da-f-]{36}$/.test(id) &&
          Number.isSafeInteger(version) &&
          version > 0,
      );
      expect(["suite", "report"].includes(kind));
      const panel = node("section", "", page);
      node("strong", text(name, 100), panel);
      node(
        "p",
        kind +
          " · " +
          text(item.author, 60) +
          " · " +
          new Date(item.date).toLocaleString() +
          " · revision " +
          version,
        panel,
      );
      const actions = node("div", "", panel);
      actions.className = "et-actions";
      button(
        actions,
        kind === "suite" ? "Load suite" : "Import report",
        async () => {
          const remote = await api("/" + id);
          if (remote.version !== version || remote.kind !== kind)
            throw Error("Item changed. Refresh and try again.");
          const data = teamPayload(kind, remote.data);
          if (kind === "suite") {
            if (
              !confirm("Replace the current local suite with " + name + "?")
            ) {
              feedback.textContent = "Local suite unchanged.";
              return;
            }
            await onSuite(data);
            localRevisions.set(id, version);
          } else await onRun(data);
          dialog.close();
        },
      );
      if (kind === "suite")
        button(actions, "Update from local suite", async () => {
          const base = localRevisions.get(id);
          const warning =
            base && base !== version
              ? "You loaded revision " +
                base +
                ". Changes or notes have been added since then. Save a separate snapshot to preserve both versions. "
              : "";
          if (
            confirm(
              warning +
                "Replace revision " +
                version +
                " of " +
                name +
                " with your local scenarios and clips?",
            )
          ) {
            const updated = await api(
              "/" + id,
              "PUT",
              { data: sharedSuite(suite) },
              version,
            );
            localRevisions.set(id, updated.version);
          }
          await refresh();
        });
      if (author === item.author)
        button(actions, "Delete", async () => {
          if (
            confirm("Delete this shared item and its discussion for everyone?")
          )
            await api("/" + id, "DELETE", undefined, version);
          await refresh();
        });
      const details = node("details", "", panel);
      node("summary", "Discussion (" + list(notes, 100).length + ")", details);
      for (const note of notes) {
        node(
          "small",
          text(note.author, 60) +
            " · " +
            new Date(note.date).toLocaleString() +
            " · on revision " +
            note.version,
          details,
        );
        node("p", text(note.text, 2000), details);
      }
      const note = node("textarea", "", node("label", "Add a note", details));
      note.maxLength = 2000;
      note.value = drafts.get(id) || "";
      details.open = drafts.has(id);
      note.oninput = () => drafts.set(id, note.value);
      button(details, "Post note", async () => {
        if (!note.value.trim()) throw Error("Write your note first.");
        await api("/" + id, "PATCH", { text: note.value }, version);
        drafts.delete(id);
        await refresh();
      });
    }
    content.replaceChildren(page);
    feedback.textContent = "Refresh to see changes from teammates.";
  }
  perform(login);
}
