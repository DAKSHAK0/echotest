import { catalog, launch } from "./studio/catalog.mjs";
import { validateReport } from "./reports.mjs";
import { redactReport } from "./redaction.mjs";
import oldDefaults from "./legacy-suite.json";
import { gateRun, defaultPolicy } from "./gate.mjs";
import { openSimulator } from "./simulator.mjs";
import { summarizeRun, unstable } from "./reports.mjs";
import defaults from "./suite.json";
import { validate, endpoint, evaluate, evaluateWithRetry } from "./engine.mjs";
import { openStorage } from "./storage.mjs";
import { generateScenarios } from "./ai.mjs";
import { openTeam } from "./team.mjs";
import { openVoiceLab } from "./voice.mjs";
import { openReports } from "./reports.mjs";
const icons = __ICONS__;
let ai, storage;
const $ = (q) => document.querySelector(q),
  main = $("main"),
  modal = $("dialog");
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;")
    .replaceAll(">", "&gt;");
const icon = (n, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[n]}</svg>`;
const btn = (act, label, ico, cls = "", title = "") =>
  `<button type="button" data-action="${act}" class="${cls}" title="${esc(title || label)}" ${!label ? 'aria-label="' + esc(title) + '"' : ""}>${ico ? icon(ico) : ""}${esc(label)}</button>`;
const tabs = ["Dashboard", "Scenarios", "Run history", "Studio"];
let suite = structuredClone(defaults),
  runs = [],
  cfg = {},
  tab = 0,
  filter = "All statuses",
  query = "",
  controller,
  progress = 0,
  timer;
function notice(msg) {
  $("#toast").textContent = msg;
  clearTimeout(timer);
  timer = setTimeout(() => ($("#toast").textContent = ""), 4500);
}
try {
  storage = await openStorage();
  storage.subscribe((message) => notice(message));
  const saved = await storage.read({
    suite: structuredClone(defaults),
    runs: [],
  });
  const legacy = localStorage.getItem("echo1");
  const data = saved || (legacy && JSON.parse(legacy));
  if (data) {
    suite = validate(data.suite);
    runs = data.runs;
    const v1 = oldDefaults.map(({ id, assertions, ...s }) => s);
    v1[7].include = ["$80"];
    const migrate = [oldDefaults, v1].some(
      (original) => JSON.stringify(original) === JSON.stringify(suite),
    );
    if (migrate) suite = structuredClone(defaults);
    if (migrate || !saved) await storage.write({ suite, runs });
    if (!saved) localStorage.removeItem("echo1");
  }
} catch (err) {
  storage = undefined;
  notice("Couldn't restore browser storage. Export changes before leaving.");
}
function save() {
  if (!storage)
    return persistWarning("Storage disabled. Export changes before closing.");
  storage
    .write({ suite, runs })
    .then(({ merged }) => {
      if (merged)
        persistWarning(
          "Combined changes from another tab. Reload for the latest version.",
        );
    })
    .catch((e) => persistWarning(e.message));
}
const sample = {
  schemaVersion: 2,
  demo: true,
  name: "Demo agent",
  date: null,
  results: await Promise.all(defaults.map((s) => evaluate(s))),
};
let current = runs[0] || sample;
const date = (r) => (r.date ? new Date(r.date).toLocaleString() : "Sample run");
const rate = (r) => Math.round(summarizeRun(r).passRate);
const marker = (s) =>
  `<span class="pill ${s}">${icon(s === "Passed" ? "CircleCheck" : "CircleX", 15)}${esc(s)}</span>`;
const wave = Array.from({ length: 139 }, (_, i) => {
  const h =
    3 +
    Math.round(
      (0.32 + 0.68 * Math.abs(Math.sin(i * 29.3))) *
        (12 + 78 * Math.sin(i * 0.077) ** 6 + 60 * Math.sin(i * 0.117) ** 8) *
        Math.min(i / 28, 1),
    );
  return `<rect x="${i * 4}" y="${85 - h / 2}" width="2.3" height="${h}" rx="1.2"/>`;
}).join("");
function dashboard() {
  const r = current,
    summary = summarizeRun(r),
    results = r.results,
    p = summary.passed,
    t = results.flatMap((x) => x.times);
  return `<section class="hero"><svg class="wave" viewBox="0 0 556 170" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="fade"><stop stop-color="#31e4bf" stop-opacity="0"/><stop offset=".45" stop-color="#42efcb"/><stop offset="1" stop-color="#12a6af"/></linearGradient></defs><g fill="url(#fade)">${wave}</g></svg>
<div class="score"><span>Pass rate</span><strong>${rate(r)}<em>%</em></strong></div>
${[["CircleCheck", "Passed", p], ["CircleX", "Failed", results.filter((x) => x.status === "Failed").length], ...(summary.flaky ? [["RefreshCw", "Flaky", summary.flaky]] : []), ...(results.some((x) => x.status === "Error") ? [["CircleX", "Errors", results.filter((x) => x.status === "Error").length]] : []), ["Clock3", "Avg. latency", t.length ? Math.round(summary.avgMs) + "<small> ms</small>" : "—"]].map(([ic, k, v]) => `<div><span>${icon(ic, 17)}${k}</span><strong>${v}</strong></div>`).join("")}</section>
<section class="panel"><div class="toolbar"><h2>Test results <b>${results.length}</b></h2><div class="tools"><label class="search">${icon("Search", 16)}<input id="search" type="search" placeholder="Search tests" aria-label="Search scenarios" value="${esc(query)}"></label><select id="status" aria-label="Status">${["All statuses", "Passed", "Failed", "Flaky", "Error"].map((k) => `<option ${k === filter ? "selected" : ""}>${k}</option>`).join("")}</select></div></div><div id="table"></div></section>`;
}
const scenarioTitle = (s) =>
  `<span class="title"><i>${icon(["CalendarDays", "CreditCard", "Languages", "PhoneForwarded", "Clock3", "CalendarClock", "CalendarX", "DollarSign"][defaults.findIndex((d) => d.name === s.name)] || (s.audio ? "Mic" : "FlaskConical"))}</i>${esc(s.name)}</span>`;
function table() {
  const rows = current.results
    .map((result, i) => {
      const { scenario: s, checks } = result;
      const status = unstable(result) ? "Flaky" : result.status;
      const times = [
        ...(result.priorAttempts || []),
        ...(result.samples || [result]),
      ].flatMap((r) => r.times);

      if (
        (filter !== "All statuses" && status !== filter) ||
        !s.name.toLowerCase().includes(query.toLowerCase())
      )
        return "";
      return `<tr data-action="result:${i}"><td><button class="bare" data-action="result:${i}">${scenarioTitle(s)}</button></td><td>${esc(s.language)}</td><td>${marker(status)}</td><td>${times.length ? Math.max(...times) + " ms" : "—"}</td><td>${checks.length ? checks.filter((x) => x.ok).length + " / " + checks.length : "—"}</td><td>${icon("ChevronRight", 16)}</td></tr>`;
    })
    .join("");
  $("#table").innerHTML = rows
    ? `<table><thead><tr>${["Scenario", "Language", "Status", "Peak latency", "Checks", ""].map((x) => "<th>" + x + "</th>").join("")}</tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="empty">No matching results.</p>';
}

function quality() {
  const all = [...runs, sample].filter((r) => r !== current);
  show(
    "Quality gate",
    `<p>Review the selected result against the default CI policy. Choose a baseline to check coverage and regressions.</p>
 <label>Baseline<select id="base-run"><option value="">No baseline · absolute limits only</option>${all.map((r, i) => `<option value="${i}">${esc(r.name)} · ${esc(date(r))}</option>`).join("")}</select></label>
 <section id="gate-summary"></section>
 <details><summary>Policy for the CLI</summary><pre>${esc(JSON.stringify({ quality_gate: defaultPolicy }, null, 2))}</pre>${btn("policy", "Download policy", "Download")}</details>`,
  );
  const base = $("#base-run");
  base.onchange = () => {
    try {
      const gate = gateRun(current, {}, all[base.value]);
      const m = gate.metrics;
      $("#gate-summary").innerHTML =
        `<h3 class="${gate.passed ? "good" : "bad"}">${gate.passed ? "Passed" : "Blocked"} · ${esc(current.name)}</h3>
   <p>${m.passed} of ${m.total} passed · ${m.flaky} flaky · p95 ${m.p95Ms ?? "—"} ms</p>
   <p>${m.coverage == null ? "Coverage and regressions unchecked." : m.coverage.toFixed(1) + "% coverage · " + m.regressions + " regressions · " + m.removed + " removed"}</p>
   ${gate.failures.map((f) => '<p class="bad">' + esc(f) + "</p>").join("")}`;
    } catch (e) {
      $("#gate-summary").textContent = e.message;
    }
  };
  base.onchange();
}
async function recovery() {
  if (!storage) return notice("Storage is unavailable in this browser.");
  const list = await storage.backups();
  show(
    "Suite recovery",
    `<p>Restoring a snapshot replaces the current suite. Run history stays unchanged. Backups may include recordings.</p>
 ${list.map((b) => `<div class="row"><p>${esc(date(b))} · ${b.count} tests</p>${btn("restore:" + b.revision, "Restore", "History")}</div>`).join("") || "<p>No saved backups yet.</p>"}
 ${list.length ? btn("eraseBackups", "Delete backups", "Trash2") : ""}`,
  );
}
function persistWarning(message) {
  const banner = $("#persist");
  banner.innerHTML = `${esc(message)} ${btn("suite", "Export local suite", "Download", "bare")} ${btn("reload", "Reload", "RefreshCw", "bare")}`;
  banner.hidden = false;
}

function aiSettings() {
  show(
    "AI settings",
    `<p>Optional chat completions endpoint. Generation sends your business description. Judging sends the reference, final prompt and reply. Use synthetic data. Calls can incur charges.</p>
    ${input("Chat completions URL", "url", ai?.url, "url")}
    ${input("Model ID", "model", ai?.model)}
    ${input("Bearer token (optional)", "key", ai?.key, "password", 'autocomplete="off"')}
    ${input("Minimum judge score", "threshold", ai?.threshold ?? 0.8, "number", 'min="0" max="1" step="0.01" required')}<p>Settings expire on reload.</p>${ai ? btn("forget", "Disconnect AI", "X", "bare") : ""}`,
    "Save AI settings",
    (d) => {
      ai = { ...d, threshold: Number(d.threshold), url: endpoint(d.url) };
      notice("AI enabled for generation and reference checks.");
    },
  );
}
function generate() {
  show(
    "Generate scenarios",
    `<label>Business and customer goals<textarea required name="description" placeholder="A dental clinic accepting weekday bookings" rows="3" maxlength="1000"></textarea></label>
  <label>Language<select name="language">${["English", "Hindi", "Hinglish", "Tamil", "Bengali", "Marathi", "Gujarati"].map((l) => "<option>" + l + "</option>").join("")}</select></label>
  ${input("Scenarios", "count", 3, "number", 'required min="1" max="10"')}
  <label>Generator<select name="mode"><option value="local">Offline templates</option><option value="ai" ${ai ? "" : "disabled"}>AI model ${ai ? "" : "· connect in AI settings"}</option></select></label>
  <p>Adds editable scenarios to your suite. Review expectations before running.</p>`,
    "Generate",
    async (d) => {
      const abort = new AbortController();
      modal.addEventListener("close", () => abort.abort(), { once: true });
      const list = await generateScenarios(
        d.description,
        d.language,
        Number(d.count),
        d.mode === "ai" ? ai : undefined,
        abort.signal,
      );
      abort.signal.throwIfAborted();
      const names = new Set(suite.map((s) => s.name));
      for (const s of list) {
        const base = s.name;
        let i = 2;
        while (names.has(s.name)) s.name = base + " (" + i++ + ")";
        names.add(s.name);
        s.id = crypto.randomUUID();
      }
      suite = validate([...suite, ...list]);
      save();
      tab = 1;
      notice("Added " + list.length + " scenarios");
    },
  );
}
function toolsBar() {
  return `<div class="quick">${btn("reports", "Compare runs", "ChartNoAxesCombined", "bare")}
 ${btn("quality", "Quality gate", "CircleCheck", "bare")}
 ${btn("sim", "Simulator", "Headphones", "bare")}
 ${btn("voice", "Voice lab", "Mic", "bare")}
 ${btn("generate", "Generate", "Sparkles", "bare")}
 ${btn("ai", ai ? "AI connected" : "AI settings", "BrainCircuit", "bare")}
 ${btn("team", "Team", "Users", "bare")}</div>`;
}
function extraChecks(s) {
  return `<details ${s.assertions?.length || s.reference ? "open" : ""}><summary>Advanced checks</summary>
 <label>Assertions · JSON array<textarea name="assertions" spellcheck="false" rows="6" placeholder='[{"type":"number","prefix":"$","value":80}]'>${esc(s.assertions ? JSON.stringify(s.assertions, null, 2) : "")}</textarea></label>
 <p>Use exact, regex, number, json, intent, outcome or tool. Set scope to final, any, all or a turn number. JSON fields also require a path. <a href="https://github.com/DAKSHAK0/echotest/blob/main/ASSERTIONS.md" target="_blank" rel="noopener">See examples</a></p>
 <label>Reference answer · optional AI judge<textarea name="reference" rows="2">${esc(s.reference || "")}</textarea></label>
 <p>A reference enables similarity and unsupported claim checks using AI settings.</p>
 ${input("Maximum word error rate (%) · optional for audio", "wer", s.maxWer == null ? "" : s.maxWer * 100, "number", 'min="0" step="any"')}
 </details>`;
}
function resultMeta(r) {
  return `<p>${[r.stats?.repeat > 1 ? r.stats.repeat + " repetitions" : "", r.firstStatus ? "First attempt · " + r.firstStatus : "", r.attempts > 1 ? r.attempts + " attempts" : "", Number.isFinite(r.costUsd) ? "$" + r.costUsd.toFixed(6) : "", Number.isFinite(r.wer) ? (r.wer * 100).toFixed(1) + "% word error rate" : ""].filter(Boolean).join(" · ")}</p>
 ${r.transcript ? "<p>Transcript · " + esc(r.transcript) + "</p>" : ""}
 ${r.scenario.personality ? "<p>Customer · " + esc(r.scenario.personality) + "</p>" : ""}`;
}

function render() {
  $("#brand").innerHTML = `<i>${icon("AudioLines", 25)}</i>EchoTest`;
  $("nav").innerHTML = tabs
    .map((k, i) =>
      btn(
        "tab:" + i,
        k,
        ["LayoutDashboard", "Layers", "History", "Blocks"][i],
        tab === i ? "active" : "",
      ),
    )
    .join("");
  $("#agent").innerHTML =
    btn(
      "config",
      (cfg.name || "Demo agent") + (cfg.systemPrompt ? " · Trial" : ""),
      cfg.url ? "Zap" : "FlaskConical",
      "agent",
    ) + btn("config", "", "Settings", "bare", "Agent settings");
  const label = controller
    ? "Stop (" + progress + "/" + suite.length + ")"
    : "Run tests";
  const runButton = btn(
    controller ? "stop" : "run",
    label,
    controller ? "Square" : "Play",
    "primary",
  );
  const desc = [
    date(current) +
      " · " +
      current.name +
      (current.demo || !current.date
        ? " · Simulated responses and latency"
        : ""),
    suite.length + " scenarios · Changes apply to the next run",
    "Last 100 runs stored in this browser",
  ][tab];
  main.innerHTML =
    tab === 3
      ? catalog(icon)
      : `${toolsBar()}<div class="heading"><div><h1>${["Test dashboard", "Scenarios", "Run history"][tab]}</h1><p>${esc(desc)}</p></div><div class="tools">${[btn("report", "Export report", "Download") + runButton, btn("import", "Import", "Upload") + btn("suite", "Export", "Download") + btn("new", "New scenario", "Plus", "primary"), btn("clear", "Clear history", "Trash2") + runButton][tab]}</div></div>` +
        [
          dashboard(),
          `<section class="panel">${suite.map((s, i) => `<div class="line">${scenarioTitle(s)}<span>${esc(s.language)} · ${s.audio ? "Audio" : s.turns.length + " turn(s)"} · ${s.limit} ms${s.reference ? " · AI" : ""}</span>${btn("edit:" + i, "", "Pencil", "bare", "Edit " + s.name)}${btn("delete:" + i, "", "Trash2", "bare", "Delete " + s.name)}</div>`).join("")}</section><br>${btn("reset", "Restore sample suite", "RefreshCw") + btn("backups", "Manage backups", "History", "bare")}`,
          `<section class="panel">${[...runs, sample].map((r, i) => `<div class="line"><strong>${esc(r.name)}</strong><span>${date(r)} · ${r.results.length} tests · ${rate(r)}% passed</span>${btn("view:" + i, "View", "ChevronRight")}</div>`).join("")}</section>`,
        ][tab];
  if (tab === 0) table();
  main.innerHTML +=
    '<footer>EchoTest 3.0 · Local workspace · <a href="https://github.com/DAKSHAK0/echotest">GitHub</a></footer>';
}
function show(title, html, submit, action) {
  modal.innerHTML = `<form><div class="row"><h2>${esc(title)}</h2>${btn("close", "", "X", "bare", "Close")}</div>${html}<p id="error"></p>${submit ? `<button class="primary">${submit}</button>` : ""}</form>`;
  modal.showModal();
  modal.scrollTop = 0;
  const form = modal.querySelector("form");
  // Never carry a bearer token to a replacement endpoint.
  const url = form.querySelector("[name=url]"),
    key = form.querySelector("[name=key]");
  if (url && key)
    url.addEventListener("input", () => {
      key.value = "";
    });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector("button.primary");
    if (!button || button.disabled) return;
    button.disabled = true;
    button.textContent = "Working…";

    try {
      await action(Object.fromEntries(new FormData(e.target)));
      if (form.isConnected) {
        modal.close();
        render();
      }
    } catch (err) {
      if (form.isConnected) {
        $("#error").textContent = err.message;
        button.disabled = false;
        button.textContent = submit;
      }
    }
  };
}
function detail(i) {
  const {
    scenario: s,
    status,
    checks,
    error,
    messages,
    times,
  } = current.results[i];
  show(
    s.name,
    `${marker(unstable(current.results[i]) ? "Flaky" : status)} <p>${esc(s.language)} · ${esc(current.name)}</p>
${resultMeta(current.results[i])}<h3>Checks</h3>${error ? `<p class="bad">${esc(error)}. Check connectivity, endpoint format and CORS settings.</p>` : ""}
${checks.map((c) => `<p class="check ${c.ok ? "good" : "bad"}">${icon(c.ok ? "CircleCheck" : "CircleX")}${esc(c.label)}</p>`).join("")}
<h3>Conversation</h3>${s.audio ? `<audio controls src="${esc(s.audio)}"></audio>` : ""}
${messages.map((m, j) => `<article class="${esc(m.role)}"><small>${j % 2 ? "Agent · " + times[(j - 1) / 2] + " ms" : "Customer"}</small><div>${esc(m.content)}</div></article>`).join("")}`,
  );
}

const input = (label, name, value = "", type = "text", extra = "required") =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
function config() {
  show(
    "Agent settings",
    `${cfg.systemPrompt ? "<p>A trial system prompt is active. Saving settings clears it.</p>" : ""}<label>Connection<select name="type"><option value="demo">Demo agent</option><option value="webhook">JSON webhook</option><option value="chat">OpenAI-compatible chat</option></select></label>
<p id="hint"></p><div id="remote">${input("Agent name", "name", cfg.name, "text", 'required maxlength="35"')}
${input("Full endpoint URL", "url", cfg.url, "url")}
${input("Model ID", "model", cfg.model)}
${input("Bearer token (optional)", "key", cfg.key, "password", 'autocomplete="off"')}
${input("Retries on failure", "retries", cfg.retries ?? 0, "number", 'min="0" max="3" required')}
<label>Retry policy<select name="retryOn"><option value="transient">Temporary provider errors</option><option value="all" ${cfg.retryOn === "all" ? "selected" : ""}>All failures and errors</option></select></label>
${input("Repetitions per scenario", "repeat", cfg.repeat ?? 1, "number", 'min="1" max="100" required')}
<p>Retries repeat the full scenario and can repeat real actions or charges.</p>
${input("Input USD per million tokens", "inputPrice", cfg.inputPrice, "number", 'min="0" step="any"')}
${input("Output USD per million tokens", "outputPrice", cfg.outputPrice, "number", 'min="0" step="any"')}
<p>Use only trusted endpoints. Running sends all suite prompts and clips to this URL. Settings stay in memory until reload. Browser requests require CORS.</p></div>`,
    "Save settings",
    (d) => {
      if (d.type !== "demo") {
        d.url = endpoint(d.url);
        d.retries = Number(d.retries);
        d.repeat = Number(d.repeat);
        for (const key of ["inputPrice", "outputPrice"])
          if (d[key]) d[key] = Number(d[key]);
          else delete d[key];
        if (suite.some((s) => s.audio) && d.type === "chat")
          throw Error("Use a webhook for audio.");
      }
      cfg = d.type === "demo" ? {} : d;
      notice("Saved. Run tests to see new results.");
    },
  );
  const sel = $("[name=type]");
  sel.value = cfg.type || "demo";
  sel.onchange = () => {
    $("#remote").hidden = sel.value === "demo";
    for (const el of modal.querySelectorAll("#remote input"))
      el.disabled = $("#remote").hidden;
    const m = $("[name=model]");
    m.disabled = m.parentElement.hidden = sel.value !== "chat";
    $("#hint").textContent = {
      demo: "Try the sample booking agent offline. Responses and timings are simulated.",
      webhook: 'POST {messages, audio?} → {"reply":"…"} · Audio is a data URL.',
      chat: "Use a full chat completions URL including /v1/chat/completions.",
    }[sel.value];
  };
  sel.onchange();
}
function edit(i) {
  const s = suite[i] || { language: "English", limit: 1000 };
  const box = (k, label) =>
    `<label>${label}<textarea name="${k}" rows="2">${esc((s[k] || []).join("\n"))}</textarea></label>`;
  show(
    s.name ? "Edit scenario" : "New scenario",
    input("Scenario name", "name", s.name) +
      input("Language label", "language", s.language) +
      box("turns", "Customer turns · one per line") +
      box("include", "Final reply must contain · one phrase per line") +
      box("exclude", "All replies must avoid · one phrase per line") +
      "<p>Use at least one phrase or advanced check. Phrase matching ignores case.</p>" +
      extraChecks(s) +
      input(
        "Maximum latency per turn (ms)",
        "limit",
        s.limit,
        "number",
        'required min="1" max="60000"',
      ) +
      `<label>Optional audio · webhook only, single turn, ≤ 1 MB<input name="audio" type="file" accept="audio/*"></label>${s.audio ? '<label><input type="checkbox" name="remove"> Remove attached clip</label>' : ""}`,
    "Save scenario",
    async (d) => {
      const lines = (k) =>
        d[k]
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean);
      const next = {
        id: s.id || crypto.randomUUID(),
        ...(s.personality ? { personality: s.personality } : {}),
        name: d.name.trim(),
        language: d.language.trim(),
        limit: Number(d.limit),
        turns: lines("turns"),
        include: lines("include"),
        exclude: lines("exclude"),
      };
      if (d.assertions.trim()) next.assertions = JSON.parse(d.assertions);
      if (d.reference.trim()) next.reference = d.reference.trim();
      if (d.wer !== "") next.maxWer = Number(d.wer) / 100;
      if (s.audio && !d.remove) next.audio = s.audio;
      if (d.audio.size) {
        if (d.audio.size > 1000000) throw Error("Clip exceeds 1 MB.");
        next.audio = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(d.audio);
        });
      }
      const list = suite.slice();
      list[i] = next;
      suite = validate(list);
      save();
    },
  );
}
function download(name, obj) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" }),
  );
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function openRun(r) {
  current = r;
  tab = 0;
  query = "";
  filter = "All statuses";
  render();
}
async function run() {
  if (suite.some((s) => s.reference) && !ai)
    return notice("Connect AI in AI settings before running reference checks.");
  const cap =
    suite.reduce((a, s) => a + s.turns.length + (s.reference ? 1 : 0), 0) *
    (cfg.repeat || 1) *
    (1 + (cfg.retries || 0));
  if (
    cfg.url &&
    cap > 50 &&
    !confirm("This run may send up to " + cap + " requests. Continue?")
  )
    return;
  controller = new AbortController();
  progress = 0;
  tab = 0;
  render();
  const results = [];
  try {
    for (const s of suite) {
      results.push(
        await evaluateWithRetry(
          s,
          { ai, ...cfg, animate: true },
          controller.signal,
        ),
      );
      progress++;
      render();
    }
    const r = {
      schemaVersion: 2,
      results,
      date: new Date().toISOString(),
      name: cfg.name || "Demo agent",
      demo: !cfg.url,
    };
    runs = [r, ...runs].slice(0, 100);
    save();
    openRun(r);
    notice("Run complete · " + rate(r) + "% passed");
  } catch (e) {
    notice(
      controller.signal.aborted
        ? "Run stopped. Previous results kept."
        : e.message,
    );
  } finally {
    controller = null;
    render();
  }
}
document.addEventListener("input", (e) => {
  if (!main.contains(e.target)) return;
  if (e.target.id === "search") {
    query = e.target.value;
    table();
  }
  if (e.target.id === "status") {
    filter = e.target.value;
    table();
  }
});
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || (el.closest("dialog") && el.closest("dialog") !== modal)) return;
  const [act, num] = el.dataset.action.split(":"),
    i = Number(num);
  if (controller && act !== "stop")
    return notice("Stop the current run first.");
  switch (act) {
    case "studio": {
      try {
        await launch(i, {
          ...structuredClone({ cfg, ai, suite, runs, current }),
          applyPrompt(text) {
            if (cfg.type !== "chat") throw Error("Choose a chat agent.");
            cfg.systemPrompt = text;
            render();
          },
          addScenarios(list) {
            const additions = structuredClone(validate(list));
            const names = new Set(suite.map((s) => s.name)),
              ids = new Set(suite.map((s) => s.id));
            for (const s of additions) {
              const base = s.name;
              let n = 2;
              while (names.has(s.name)) s.name = base + " (" + n++ + ")";
              names.add(s.name);
              if (!s.id || ids.has(s.id)) s.id = crypto.randomUUID();
              ids.add(s.id);
            }
            suite = validate([...suite, ...additions]);
            save();
            render();
          },
          addRun(run) {
            const r = structuredClone(validateReport(run));
            runs = [r, ...runs].slice(0, 100);
            current = r;
            save();
            render();
          },
        });
      } catch (e) {
        notice(e.message);
      }
      break;
    }
    case "sim":
      openSimulator(cfg, ai);
      break;
    case "reload":
      location.reload();
      break;
    case "quality":
      quality();
      break;
    case "policy":
      download("echotest", { quality_gate: defaultPolicy });
      break;
    case "backups":
      try {
        await recovery();
      } catch (e) {
        notice(e.message);
      }
      break;
    case "restore":
      if (confirm("Replace this suite with the saved version?"))
        try {
          const data = await storage.restore(i);
          suite = validate(data.suite);
          runs = data.runs;
          modal.close();
          render();
          notice("Restored.");
        } catch (e) {
          $("#error").textContent = e.message;
        }
      break;
    case "eraseBackups":
      if (confirm("Permanently delete all suite backups?"))
        try {
          await storage.clearBackups();
          modal.close();
        } catch (e) {
          $("#error").textContent = e.message;
        }
      break;
    case "ai":
      aiSettings();
      break;
    case "forget":
      ai = undefined;
      modal.close();
      render();
      break;
    case "generate":
      generate();
      break;
    case "reports":
      openReports([...runs, sample]);
      break;
    case "voice":
      openVoiceLab();
      break;
    case "team":
      openTeam({
        suite,
        runs,
        onSuite: (list) => {
          suite = validate(list);
          tab = 1;
          save();
          render();
        },
        onRun: (r) => {
          runs = [r, ...runs].slice(0, 100);
          save();
          openRun(r);
        },
      });
      break;
    case "tab":
      tab = i;
      render();
      break;
    case "config":
      config();
      break;
    case "run":
      run();
      break;
    case "stop":
      controller.abort();
      break;
    case "report":
      show(
        "Export report",
        '<p>Masked JSON strips audio and common identifiers. Check it manually before sharing. Use the full report for local comparisons and gates.</p><div class="tools">' +
          btn("masked", "Masked JSON", "Download") +
          btn("raw", "Full JSON", "FileJson") +
          "</div>",
      );
      break;
    case "masked":
      download("echotest-masked", redactReport(current));
      modal.close();
      break;
    case "raw":
      download("echotest-report", current);
      modal.close();
      break;
    case "suite":
      download("suite", { schemaVersion: 2, scenarios: suite });
      break;
    case "view":
      openRun(runs[i] || sample);
      break;
    case "result":
      detail(i);
      break;
    case "close":
      modal.close();
      break;
    case "new":
      edit(suite.length);
      break;
    case "edit":
      edit(i);
      break;
    case "import":
      show(
        "Replace suite",
        '<p>Import a trusted EchoTest JSON suite. This replaces your current scenarios.</p><input required name="file" type="file" accept=".json">',
        "Import",
        async (d) => {
          const data = JSON.parse(await d.file.text());
          if (!Array.isArray(data) && data?.schemaVersion !== 2)
            throw Error("Use a legacy array or version 2 suite.");
          suite = validate(Array.isArray(data) ? data : data.scenarios);
          save();
        },
      );
      break;
    case "delete":
      if (suite.length === 1) return notice("Keep at least one scenario.");
      if (confirm("Delete " + suite[i].name + "?")) suite.splice(i, 1);
      save();
      render();
      break;
    case "reset":
      if (confirm("Replace current scenarios with the sample suite?"))
        suite = structuredClone(defaults);
      save();
      render();
      break;
    case "clear":
      if (confirm("Delete all saved runs?")) {
        runs = [];
        current = sample;
        save();
        render();
      }
      break;
  }
});
render();
