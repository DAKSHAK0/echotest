import { sharedSuite, validateRun } from "../team.mjs";
import { defaultPolicy } from "../gate.mjs";

export function prepareJob(suite, repeat) {
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 20)
    throw Error("Choose 1–20 repetitions.");
  const scenarios = sharedSuite(suite);
  if (scenarios.some((s) => s.reference || s.audio))
    throw Error("Use the local runner for recordings and AI reference checks.");
  const job = { schemaVersion: 2, scenarios, repeat };
  if (new TextEncoder().encode(JSON.stringify(job)).length > 4 * 1024 * 1024)
    throw Error("Suite exceeds the 4 MiB platform limit.");
  return job;
}

export function platformReport(job) {
  if (!["passed", "blocked"].includes(job?.state) || !job.report)
    throw Error("Report unavailable. Refresh the queue.");
  const report = job.report;
  return validateRun(
    report.gate
      ? { ...report, gate: { policy: defaultPolicy, ...report.gate } }
      : report,
  );
}
const validID = (id) =>
  typeof id === "string" &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const date = (s) => (s ? new Date(s).toLocaleString() : "—");
function node(parent, tag, label = "", cls = "") {
  const el = document.createElement(tag);
  el.textContent = label;
  el.className = cls;
  parent.append(el);
  return el;
}
export function open({ suite, addRun }) {
  const d = node(document.body, "dialog", "", "studio-team");
  d.setAttribute("aria-label", "Hosted workspace");
  d.innerHTML = `<header><div><small>PLATFORM</small><h2>Hosted workspace</h2></div><button>Close</button></header><p role="status"></p><section></section>`;
  const content = d.querySelector("section"),
    message = d.querySelector("[role=status]");
  const controller = new AbortController();
  let token = "",
    pending,
    refreshTimer,
    repeat = 1;
  d.querySelector("header button").onclick = () => d.close();
  function reset() {
    token = "";
    pending = null;
    clearTimeout(refreshTimer);
    content.replaceChildren();
  }
  d.onclose = () => {
    controller.abort();
    reset();
    d.remove();
  };
  async function api(path, method = "GET", data, key) {
    const response = await fetch(path, {
      method,
      cache: "no-store",
      credentials: "omit",
      mode: "same-origin",
      redirect: "error",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(data
          ? { "Content-Type": "application/json", "Idempotency-Key": key }
          : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw Error(result?.error || "Platform request failed.");
    return result;
  }
  async function perform(fn) {
    if (content.inert || !d.open) return;
    content.inert = true;
    clearTimeout(refreshTimer);
    message.textContent = "Working…";
    try {
      await fn();
    } catch (e) {
      message.textContent = e.message;
      d.scrollTop = 0;
    } finally {
      content.inert = false;
    }
  }
  function button(parent, label, fn, cls = "") {
    const b = node(parent, "button", label, cls);
    b.type = "button";
    b.onclick = () => perform(fn);
    return b;
  }
  async function login() {
    reset();
    try {
      if (
        location.protocol !== "https:" &&
        !(
          location.protocol === "http:" &&
          ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)
        )
      )
        throw Error();
      if ((await api("/healthz")).ok !== true) throw Error();
    } catch {
      message.textContent =
        "Open the dashboard served by your EchoTest platform to connect.";
      node(content, "h3", "Self-hosted setup");
      node(
        content,
        "p",
        "Start the API, PostgreSQL and a worker using platform/README.md. Open the API root in your browser. The default local address is http://127.0.0.1:3220/.",
      );
      node(
        content,
        "p",
        "This copy cannot access a separately hosted platform. No token has been sent.",
      );
      return;
    }
    message.textContent =
      "Connected to " +
      location.host +
      ". Use your platform token on trusted hosts only.";
    const form = node(content, "form");
    const input = node(
      node(form, "label", "Personal API token or OIDC bearer token"),
      "input",
    );
    input.required = true;
    input.type = "password";
    input.autocomplete = "off";
    node(
      form,
      "p",
      "Tokens stay in this dialog and expire here when you close it. Browser agent and AI settings are never submitted.",
    );
    node(form, "button", "Sign in", "primary");
    form.onsubmit = (e) => {
      e.preventDefault();
      perform(async () => {
        token = input.value.trim();
        input.value = "";
        if (!token) throw Error("Enter a token.");
        try {
          await refresh();
        } catch (error) {
          token = "";
          throw error;
        }
      });
    };
  }
  async function refresh() {
    const [{ tenant, role, jobs }, metrics] = await Promise.all([
      api("/v1/runs"),
      api("/v1/metrics"),
    ]);
    if (
      !["viewer", "runner", "admin"].includes(role) ||
      !Array.isArray(jobs) ||
      !Array.isArray(metrics?.jobs) ||
      jobs.some((j) => !validID(j.id))
    )
      throw Error("Unexpected platform response.");
    const page = document.createDocumentFragment();
    const bar = node(page, "div", "", "st-tools");
    node(bar, "strong", tenant + " · " + role);
    button(bar, "Refresh", refresh);
    if (role === "admin") button(bar, "Audit log", audit);
    button(bar, "Sign out", login);
    const grid = node(page, "div", "", "st-grid");
    const counts = new Map(
      metrics.jobs.map((row) => [row.state, Number(row.count)]),
    );
    for (const [label, keys] of [
      ["In queue", ["queued"]],
      ["Running", ["running"]],
      ["Passed", ["passed"]],
      ["Needs review", ["blocked", "failed", "interrupted"]],
    ]) {
      const el = node(grid, "div", label);
      node(
        el,
        "strong",
        keys.reduce((n, k) => n + (counts.get(k) || 0), 0),
      );
    }
    if (role !== "viewer") {
      const control = node(page, "div", "", "st-queue");
      const label = node(control, "label", "Repetitions (1–20)");
      const input = node(label, "input");
      Object.assign(input, {
        type: "number",
        min: 1,
        max: 20,
        step: 1,
        value: repeat,
      });
      input.oninput = () => (repeat = input.value);
      node(
        control,
        "p",
        suite.length +
          " local tests · the workspace worker chooses the agent. Prompts and results may be visible to everyone in this workspace.",
      );
      button(
        control,
        "Queue suite",
        async () => {
          const job = prepareJob(suite, Number(input.value));
          const turns =
            job.repeat *
            job.scenarios.reduce((sum, s) => sum + s.turns.length, 0);
          const text = JSON.stringify(job);
          if (
            !confirm(
              "Submit " +
                turns +
                " customer turns to " +
                tenant +
                "? This may trigger real actions and charges.",
            )
          ) {
            message.textContent = "Submission cancelled.";
            return;
          }
          if (pending?.text !== text)
            pending = { text, key: crypto.randomUUID() };
          const result = await api("/v1/runs", "POST", job, pending.key);
          if (!validID(result.id))
            throw Error("Unexpected response. Refresh before retrying.");
          pending = null;
          await refresh();
          message.textContent = "Submitted " + result.id + " · " + result.state;
        },
        "primary",
      );
    }
    node(page, "h3", "Run history");
    if (!jobs.length) node(page, "p", "No runs in this workspace yet.");
    for (const job of jobs) {
      const row = node(page, "div", "", "st-history");
      const title = node(row, "div");
      node(title, "strong", job.state + " · " + job.id.slice(0, 8));
      node(title, "p", (job.actor || "Worker") + " · " + date(job.created));
      title.title = job.id;
      if (["passed", "blocked"].includes(job.state))
        button(row, "Import report", async () => {
          if (
            !confirm(
              "Save this report and its transcripts in local browser history?",
            )
          ) {
            message.textContent = "Import cancelled.";
            return;
          }
          const data = await api("/v1/runs/" + job.id);
          if (data.id !== job.id) throw Error("Unexpected job identifier.");
          addRun(platformReport(data));
          d.close();
        });
      if (role === "admin" && job.state !== "running")
        button(row, "Delete", async () => {
          if (
            confirm("Permanently delete job " + job.id + " for this workspace?")
          )
            await api("/v1/runs/" + job.id, "DELETE");
          await refresh();
        });
    }
    content.replaceChildren(page);
    const busy = jobs.some((j) => ["running", "queued"].includes(j.state));
    message.textContent = busy
      ? "Active queue · refreshes every 10 seconds."
      : "Updated " + new Date().toLocaleTimeString();
    if (busy && d.open)
      refreshTimer = setTimeout(() => perform(refresh), 10000);
  }
  async function audit() {
    const events = await api("/v1/audit");
    if (!Array.isArray(events)) throw Error("Invalid audit response.");
    content.replaceChildren();
    button(content, "Back to queue", refresh);
    node(content, "h3", "Workspace audit");
    for (const entry of events) {
      const row = node(content, "div", "", "st-history");
      node(row, "strong", entry.actor + " · " + entry.action);
      node(row, "p", date(entry.created) + " · " + (entry.job || "—"));
    }
    message.textContent = events.length + " recent events";
  }
  d.showModal();
  perform(login);
}
