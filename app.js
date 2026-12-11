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
const tabs = ["Dashboard", "Scenarios", "Run history"];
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
  const data = JSON.parse(localStorage.getItem("echo1"));
  if (data) {
    suite = validate(data.suite);
    runs = data.runs;
  }
} catch {
  notice("Local data unavailable. Using defaults.");
}
function save() {
  try {
    localStorage.setItem("echo1", JSON.stringify({ suite, runs }));
  } catch {
    notice("Browser storage full or disabled. Export before closing.");
  }
}
const sample = {
  name: "Demo agent",
  date: null,
  results: await Promise.all(defaults.map((s) => evaluate(s))),
};
let current = runs[0] || sample;
const date = (r) => (r.date ? new Date(r.date).toLocaleString() : "Sample run");
const rate = (r) =>
  Math.round(
    (100 * r.results.filter((x) => x.status === "Passed").length) /
      r.results.length,
  );
const marker = (s) =>
  `<span class="pill ${s}">${icon(s === "Passed" ? "CircleCheck" : "CircleX", 15)}${s}</span>`;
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
    results = r.results,
    p = results.filter((x) => x.status === "Passed").length,
    t = results.flatMap((x) => x.times);
  return `<section class="hero"><svg class="wave" viewBox="0 0 556 170" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="fade"><stop stop-color="#31e4bf" stop-opacity="0"/><stop offset=".45" stop-color="#42efcb"/><stop offset="1" stop-color="#12a6af"/></linearGradient></defs><g fill="url(#fade)">${wave}</g></svg>
<div class="score"><span>Pass rate</span><strong>${rate(r)}<em>%</em></strong></div>
${[["CircleCheck", "Passed", p], ["CircleX", "Failed", results.filter((x) => x.status === "Failed").length], ...(results.some((x) => x.status === "Error") ? [["CircleX", "Errors", results.filter((x) => x.status === "Error").length]] : []), ["Clock3", "Avg. latency", t.length ? Math.round(t.reduce((a, b) => a + b) / t.length) + "<small> ms</small>" : "—"]].map(([ic, k, v]) => `<div><span>${icon(ic, 17)}${k}</span><strong>${v}</strong></div>`).join("")}</section>
<section class="panel"><div class="toolbar"><h2>Test results <b>${results.length}</b></h2><div class="tools"><label class="search">${icon("Search", 16)}<input id="search" type="search" placeholder="Search tests" aria-label="Search scenarios" value="${esc(query)}"></label><select id="status" aria-label="Status">${["All statuses", "Passed", "Failed", "Error"].map((k) => `<option ${k === filter ? "selected" : ""}>${k}</option>`).join("")}</select></div></div><div id="table"></div></section>`;
}
const scenarioTitle = (s) =>
  `<span class="title"><i>${icon(["CalendarDays", "CreditCard", "Languages", "PhoneForwarded", "Clock3", "CalendarClock", "CalendarX", "DollarSign"][defaults.findIndex((d) => d.name === s.name)] || (s.audio ? "Mic" : "FlaskConical"))}</i>${esc(s.name)}</span>`;
function table() {
  const rows = current.results
    .map(({ scenario: s, status, times, checks }, i) => {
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
function render() {
  $("#brand").innerHTML = `<i>${icon("AudioLines", 25)}</i>EchoTest`;
  $("nav").innerHTML = tabs
    .map((k, i) =>
      btn(
        "tab:" + i,
        k,
        ["LayoutDashboard", "Layers", "History"][i],
        tab === i ? "active" : "",
      ),
    )
    .join("");
  $("#agent").innerHTML =
    btn(
      "config",
      cfg.name || "Demo agent",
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
    "Last 20 runs stored in this browser",
  ][tab];
  main.innerHTML =
    `<div class="heading"><div><h1>${["Test dashboard", "Scenarios", "Run history"][tab]}</h1><p>${esc(desc)}</p></div><div class="tools">${[btn("report", "Export report", "Download") + runButton, btn("import", "Import", "Upload") + btn("suite", "Export", "Download") + btn("new", "New scenario", "Plus", "primary"), btn("clear", "Clear history", "Trash2") + runButton][tab]}</div></div>` +
    [
      dashboard(),
      `<section class="panel">${suite.map((s, i) => `<div class="line">${scenarioTitle(s)}<span>${esc(s.language)} · ${s.audio ? "Audio" : s.turns.length + " turn(s)"} · ${s.limit} ms</span>${btn("edit:" + i, "", "Pencil", "bare", "Edit " + s.name)}${btn("delete:" + i, "", "Trash2", "bare", "Delete " + s.name)}</div>`).join("")}</section><br>${btn("reset", "Restore sample suite", "RefreshCw")}`,
      `<section class="panel">${[...runs, sample].map((r, i) => `<div class="line"><strong>${esc(r.name)}</strong><span>${date(r)} · ${r.results.length} tests · ${rate(r)}% passed</span>${btn("view:" + i, "View", "ChevronRight")}</div>`).join("")}</section>`,
    ][tab];
  if (tab === 0) table();
  main.innerHTML += "<footer>EchoTest · Local workspace</footer>";
}
function show(title, html, submit, action) {
  modal.innerHTML = `<form><div class="row"><h2>${esc(title)}</h2>${btn("close", "", "X", "bare", "Close")}</div>${html}<p id="error"></p>${submit ? `<button class="primary">${submit}</button>` : ""}</form>`;
  modal.showModal();
  modal.scrollTop = 0;
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await action(Object.fromEntries(new FormData(e.target)));
      modal.close();
      render();
    } catch (err) {
      $("#error").textContent = err.message;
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
    `${marker(status)} <p>${esc(s.language)} · ${esc(current.name)}</p>
<h3>Checks</h3>${error ? `<p class="bad">${esc(error)}. Check connectivity, endpoint format and CORS settings.</p>` : ""}
${checks.map((c) => `<p class="check ${c.ok ? "good" : "bad"}">${icon(c.ok ? "CircleCheck" : "CircleX")}${esc(c.label)}</p>`).join("")}
<h3>Conversation</h3>${s.audio ? `<audio controls src="${esc(s.audio)}"></audio>` : ""}
${messages.map((m, j) => `<article class="${m.role}"><small>${j % 2 ? "Agent · " + times[(j - 1) / 2] + " ms" : "Customer"}</small><div>${esc(m.content)}</div></article>`).join("")}`,
  );
}

const input = (label, name, value = "", type = "text", extra = "required") =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
function config() {
  show(
    "Agent settings",
    `<label>Connection<select name="type"><option value="demo">Demo agent</option><option value="webhook">JSON webhook</option><option value="chat">OpenAI-compatible chat</option></select></label>
<p id="hint"></p><div id="remote">${input("Agent name", "name", cfg.name, "text", 'required maxlength="35"')}
${input("Full endpoint URL", "url", cfg.url, "url")}
${input("Model ID", "model", cfg.model)}
${input("Bearer token (optional)", "key", cfg.key, "password", 'autocomplete="off"')}
<p>Use only trusted endpoints. Running sends all suite prompts and clips to this URL. Settings stay in memory until reload. Browser requests require CORS.</p></div>`,
    "Save settings",
    (d) => {
      if (d.type !== "demo") {
        d.url = endpoint(d.url);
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
    for (const el of modal.querySelectorAll("input"))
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
      "<p>Enter at least one phrase. Matching ignores case.</p>" +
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
        name: d.name.trim(),
        language: d.language.trim(),
        limit: Number(d.limit),
        turns: lines("turns"),
        include: lines("include"),
        exclude: lines("exclude"),
      };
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
  controller = new AbortController();
  progress = 0;
  tab = 0;
  render();
  const results = [];
  try {
    for (const s of suite) {
      results.push(
        await evaluate(s, { ...cfg, animate: true }, controller.signal),
      );
      progress++;
      render();
    }
    const r = {
      results,
      date: new Date().toISOString(),
      name: cfg.name || "Demo agent",
      demo: !cfg.url,
    };
    runs = [r, ...runs].slice(0, 20);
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
  if (e.target.id === "search") {
    query = e.target.value;
    table();
  }
  if (e.target.id === "status") {
    filter = e.target.value;
    table();
  }
});
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const [act, num] = el.dataset.action.split(":"),
    i = Number(num);
  if (controller && act !== "stop")
    return notice("Stop the current run first.");
  switch (act) {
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
      download("echotest-report", current);
      break;
    case "suite":
      download("suite", suite);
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
          suite = validate(JSON.parse(await d.file.text()));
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
