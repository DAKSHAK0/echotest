import { validate } from "./engine.mjs";
import { validateReport } from "./reports.mjs";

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
        pick(a, [
          "type",
          "negate",
          "value",
          "prefix",
          "tolerance",
          "path",
          "scope",
          "day",
          "time",
          "date",
          "name",
          "arguments",
        ]),
      );
    return clean;
  });
  return validate(suite);
}
// validateReport enforces outcome enums, repeat bounds, and matching attempt counts.
// Filter extra metadata so service-specific responses and credentials stay local.
function attempt(value) {
  const out = pick(value, ["status", "firstStatus", "attempts", "costUsd"]);
  if (value.error != null) out.error = text(value.error);
  if (value.transient != null) {
    expect(typeof value.transient === "boolean");
    out.transient = value.transient;
  }
  if (value.retryAfterMs != null) out.retryAfterMs = number(value.retryAfterMs);
  if (value.failureTypes !== undefined)
    out.failureTypes = list(value.failureTypes, 500).map((k) => text(k, 100));
  out.times = list(value.times, 20).map(number);
  return out;
}
function figures(value, fields) {
  const obj = pick(value, fields.split(" "));
  for (const [key, v] of Object.entries(obj)) {
    if (key === "fail_on_removed_tests") expect(typeof v === "boolean");
    else if (v !== null) number(v);
  }
  return obj;
}
function result(value, scenario) {
  const r = attempt(value);
  if (value.transcript != null) r.transcript = text(value.transcript);
  if (value.wer != null) r.wer = number(value.wer);
  r.messages = list(value.messages, 40).map((m) => {
    expect(["assistant", "user"].includes(m?.role));
    return { role: m.role, content: text(m.content) };
  });
  r.checks = list(value.checks, 500).map((c) => {
    expect(typeof c?.ok === "boolean");
    const check = { label: text(c.label), ok: c.ok };
    if (c.failureType !== undefined)
      check.failureType = text(c.failureType, 100);
    return check;
  });
  if (value.samples) r.samples = value.samples.map(attempt);
  if (value.priorAttempts) r.priorAttempts = value.priorAttempts.map(attempt);
  if (value.stats)
    r.stats = figures(
      value.stats,
      "repeat passed failed errors flaky firstPassRate passRate p50Ms p95Ms meanMs stdDevMs",
    );
  r.scenario = scenario;
  return r;
}
export function validateRun(run) {
  validateReport(run);
  const rows = run.results;
  const scenarios = sharedSuite(rows.map((r) => r.scenario));
  const out = {
    name: text(run.name ?? "Imported run", 300),
    date: run.date == null ? null : text(run.date, 64),
    demo: run.demo === true,
  };
  if (run.schemaVersion !== undefined) out.schemaVersion = run.schemaVersion;
  if (out.date !== null) expect(Number.isFinite(Date.parse(out.date)));
  if (run.gate != null) {
    const { passed, failures, metrics, policy } = run.gate;
    expect(typeof passed === "boolean");
    out.gate = {
      passed,
      failures: list(failures, 100).map((x) => text(x, 5000)),
      metrics: figures(
        metrics,
        "total passed errors flaky passRate errorRate p95Ms coverage regressions removed changed",
      ),
      policy: figures(
        policy,
        "minimum_pass_rate minimum_coverage maximum_regressions maximum_flaky_tests maximum_p95_latency_ms maximum_error_rate fail_on_removed_tests",
      ),
    };
  }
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
    const { author, items, role = "editor" } = await api();
    const publishing = role === "admin" || role === "editor";
    const page = document.createDocumentFragment();
    const toolbar = node("div", "", page);
    toolbar.className = "et-actions";
    node("strong", text(author, 60) + " · " + text(role, 12), toolbar);
    button(toolbar, "Refresh", refresh);
    button(toolbar, "Sign out", () => {
      drafts.clear();
      return login();
    });
    if (publishing) {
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
      const privacy = node("label", "", box);
      const hide = node("input", "", privacy);
      hide.type = "checkbox";
      privacy.append(
        " Private snapshot · only you can access it in the team app",
      );
      button(box, "Share with team", async () => {
        if (!input.value.trim()) throw Error("Add a title.");
        const index = select.selectedIndex;
        const kind = index ? "report" : "suite";
        await api("", "POST", {
          private: hide.checked,
          name: input.value,
          kind,
          data: teamPayload(kind, index ? runs[index - 1] : suite),
        });
        await refresh();
      }).className = "primary";
    }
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
      node(
        "strong",
        (item.private ? "Private · " : "") + text(name, 100),
        panel,
      );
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
      if (publishing && kind === "suite")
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
      if (
        role === "admin" ||
        (publishing && author === (item.owner ?? item.author))
      )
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
      if (role === "viewer") continue;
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
