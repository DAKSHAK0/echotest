// Pure comparisons and portable, script-free reports. Browser-only actions live at the end.
const statuses = ["Passed", "Failed", "Error"];
const finite = (n) => Number.isFinite(n) && n >= 0;
const sum = (list) => list.reduce((n, v) => n + v, 0);
const round = (n) => +n.toFixed(2);
const safe = (text) =>
  String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const ms = (n) => (finite(n) ? Math.round(n) + " ms" : "—");
const percent = (n) => (finite(n) ? round(n) + "%" : "—");
const usd = (n) =>
  finite(n)
    ? "$" +
      n.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 7,
      })
    : "—";
const peak = (result) =>
  result?.times.length ? Math.max(...result.times) : null;
const runLabel = (run) =>
  [
    run.name || "Agent",
    run.date ? new Date(run.date).toLocaleString() : "Sample run",
    run.demo || run.date === null ? "Simulated" : null,
  ]
    .filter(Boolean)
    .join(" · ");

function validateReport(run) {
  if (
    !Array.isArray(run?.results) ||
    !run.results.length ||
    run.results.length > 100
  )
    throw Error("Choose a JSON report with 1–100 results.");
  const ids = new Set(),
    names = new Set();
  for (const r of run.results) {
    const s = r?.scenario;
    if (
      typeof s?.name !== "string" ||
      !s.name.trim() ||
      names.has(s.name) ||
      (s.id != null &&
        (typeof s.id !== "string" || !s.id.trim() || ids.has(s.id))) ||
      !statuses.includes(r.status) ||
      !Array.isArray(r.times) ||
      r.times.length > 100 ||
      !r.times.every(finite) ||
      [r.checks, r.messages].some(
        (v) =>
          v != null &&
          (!Array.isArray(v) || !v.every((x) => x && typeof x === "object")),
      )
    )
      throw Error("Invalid result or duplicate scenario name or ID.");
    names.add(s.name);
    ids.add(s.id);
  }
}

// Compare test inputs independently of JSON property order. IDs and display names
// are matched separately. Retain fields we don't understand to avoid false regressions.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}
function changedKeys(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.delete("id");
  keys.delete("name");
  return [...keys].filter(
    (k) => JSON.stringify(canonical(a[k])) !== JSON.stringify(canonical(b[k])),
  );
}
function stats(results) {
  const times = results.flatMap((r) => r.times).sort((a, b) => a - b);
  const costs = results.map((r) => r.costUsd).filter(finite);
  const passed = results.filter((r) => r.status === "Passed").length;
  const errors = results.filter((r) => r.status === "Error").length;
  const percentile = (p) => times[Math.ceil(times.length * p) - 1] ?? null;
  return {
    total: results.length,
    passed,
    failed: results.length - passed - errors,
    errors,
    passRate: round((100 * passed) / results.length),
    turns: times.length,
    avgMs: times.length ? round(sum(times) / times.length) : null,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    maxMs: percentile(1),
    costUsd: costs.length ? sum(costs) : null,
    priced: costs.length,
    retries: sum(
      results.map((r) =>
        Number.isInteger(r.attempts) && r.attempts > 1 ? r.attempts - 1 : 0,
      ),
    ),
  };
}
function diffRow(before, after, baseIndex, candidateIndex) {
  const fields =
    before && after ? changedKeys(before.scenario, after.scenario) : [];
  let change = "Unchanged";
  if (!before) change = "Added";
  else if (!after) change = "Removed";
  else if (fields.length) change = "Changed";
  else if (before.status !== after.status)
    change =
      before.status === "Passed"
        ? "Regression"
        : after.status === "Passed"
          ? "Fixed"
          : "Failure changed";
  const oldPeak = peak(before),
    newPeak = peak(after);
  return {
    name: (after || before).scenario.name,
    id: after?.scenario.id ?? before?.scenario.id ?? null,
    change,
    fields,
    baseIndex,
    candidateIndex,
    before: before?.status ?? null,
    after: after?.status ?? null,
    peakDeltaMs: oldPeak != null && newPeak != null ? newPeak - oldPeak : null,
  };
}
export function compareRuns(baseline, candidate) {
  validateReport(baseline);
  validateReport(candidate);
  const before = baseline.results,
    after = candidate.results;
  // Match IDs first. Names are a fallback only if at least one ID is absent.
  const matches = after.map((a) =>
    a.scenario.id
      ? before.findIndex((b) => b.scenario.id === a.scenario.id)
      : -1,
  );
  const used = new Set(matches.filter((i) => i >= 0));
  const rows = after.map((a, i) => {
    let j = matches[i];
    if (j < 0)
      j = before.findIndex(
        (b, k) =>
          !used.has(k) &&
          (!a.scenario.id || !b.scenario.id) &&
          a.scenario.name === b.scenario.name,
      );
    if (j >= 0) used.add(j);
    return diffRow(before[j], a, j < 0 ? null : j, i);
  });
  before.forEach((b, j) => {
    if (!used.has(j)) rows.push(diffRow(b, null, j, null));
  });
  const count = (key) => rows.filter((r) => r.change === key).length;
  return {
    baseline: stats(before),
    candidate: stats(after),
    regressions: count("Regression"),
    fixes: count("Fixed"),
    added: count("Added"),
    removed: count("Removed"),
    changed: count("Changed"),
    comparable: used.size - count("Changed"),
    rows,
  };
}
const css = `
.et-report {font:14px/1.5 Inter,system-ui,sans-serif;color:#152c41;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.et-report h3 {margin:22px 0 8px;font-size:16px;letter-spacing:-.3px}
.et-report .et-muted {font-size:12px;color:#55687b}
.et-report .et-good {color:#007561}.et-report .et-bad{color:#b42143}
.et-report .et-numbers {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));background:#112b40;color:#e0ebf5;padding:16px 20px;gap:12px;border-radius:13px;margin:14px 0;font-size:12px}
.et-report .et-numbers strong{display:block;color:white;font-size:clamp(17px,2vw,23px);letter-spacing:-.6px}
.et-report .et-numbers div:first-child strong{color:#69f5d3}
.et-report .et-plot{display:grid;grid-template-columns:65px 1fr minmax(55px,auto);align-items:center;gap:4px 13px;font-size:12px;margin:7px 0}
.et-report .et-bars{display:grid;gap:3px}
.et-report .et-bars span{height:7px;display:block;background:#008577;border-radius:4px;min-width:1px}
.et-report .et-bars .et-baseline{background:#90a1b9}
.et-report details{border-top:1px solid #dbe4ed;padding:11px 0}
.et-report summary{cursor:pointer;list-style:none}
.et-report summary::-webkit-details-marker{display:none}
.et-report summary div{display:grid;grid-template-columns:minmax(0,1fr) minmax(105px,auto) 120px;gap:7px;align-items:center;font-size:13px}
.et-report summary strong::before{content:"＋";margin-right:7px;color:#008577}
.et-report details[open] summary strong::before{content:"−"}
.et-report .et-pair{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:14px;margin-top:10px}
.et-report .et-detail{padding:14px;border-radius:9px;background:#f3f6fa;font-size:13px}
.et-report .et-chat{border-top:1px solid #dee4ee;margin-top:8px;padding-top:7px;white-space:pre-wrap}
.et-report .et-detail ul{padding-left:16px;margin:8px 0}
@media(max-width:640px){
.et-report .et-numbers{grid-template-columns:repeat(2,minmax(0,1fr))}
.et-report .et-pair{display:block}.et-report .et-detail{margin-top:8px}
.et-report summary div{grid-template-columns:1fr auto}
.et-report summary strong{grid-column:1/-1}}
@media print{.et-report{print-color-adjust:exact;-webkit-print-color-adjust:exact}
.et-report h3,.et-report summary{break-after:avoid}.et-report .et-pair{display:block}
.et-report .et-detail,.et-report .et-plot{break-inside:avoid}.et-report summary strong::before{display:none}}`;

function detail(r, label) {
  if (!r) return "";
  return `<div class="et-detail"><strong>${label} · ${safe(r.scenario.name)} · ${r.status}</strong>
  <div class="et-muted">${safe(r.scenario.language || "")} · ${ms(peak(r))} peak · ${usd(r.costUsd)} · ${Number.isInteger(r.attempts) ? r.attempts : 1} attempt(s)${finite(r.wer) ? " · " + percent(100 * r.wer) + " WER" : ""}</div>
  ${r.transcript ? `<div>Transcript · ${safe(r.transcript)}</div>` : ""}
  ${r.error ? `<div class="et-bad">${safe(r.error)}</div>` : ""}
  <ul>${(r.checks || []).map((c) => `<li class="${c.ok ? "et-good" : "et-bad"}">${c.ok ? "Pass" : "Fail"} · ${safe(c.label)}</li>`).join("")}</ul>
  ${(r.messages || []).map((m) => `<div class="et-chat"><strong>${m.role === "assistant" ? "Agent" : "Customer"}</strong> · ${safe(m.content)}</div>`).join("")}</div>`;
}
function plot(a, b) {
  const maximum = Math.max(1, a.maxMs || 0, b?.maxMs || 0);
  const bar = (v, base = false) =>
    `<span class="${base ? "et-baseline" : ""}" style="width:${finite(v) ? (v / maximum) * 100 : 0}%"></span>`;
  return (
    `<h3>Turn latency</h3><div class="et-muted">${b ? "Baseline (gray) → candidate (teal) · " : ""}${a.turns} completed turns in the selected run</div>` +
    [
      ["Median", "p50Ms"],
      ["Mean", "avgMs"],
      ["P95", "p95Ms"],
      ["Peak", "maxMs"],
    ]
      .map(
        ([name, key]) =>
          `<div class="et-plot"><span>${name}</span><div class="et-bars">${b ? bar(b[key], true) : ""}${bar(a[key])}</div><span>${b ? ms(b[key]) + " → " : ""}${ms(a[key])}</span></div>`,
      )
      .join("")
  );
}
function body(run, base, expand = false) {
  validateReport(run);
  const diff = base ? compareRuns(base, run) : null;
  const a = diff?.candidate || stats(run.results),
    b = diff?.baseline;
  const tile = (title, value, prior) =>
    `<div>${title}<strong>${value}</strong>${b ? "from " + prior : ""}</div>`;
  const rows =
    diff?.rows ??
    run.results.map((r, i) => ({
      candidateIndex: i,
      name: r.scenario.name,
      after: r.status,
      change: r.status,
    }));
  const changes = diff
    ? `<div><strong class="et-bad">${diff.regressions} regressions</strong> · <strong class="et-good">${diff.fixes} fixed</strong> · ${diff.comparable} comparable</div>
    <div class="et-muted">${diff.added} added · ${diff.removed} removed · ${diff.changed} changed. Totals cover each whole run. Only unchanged tests count toward regressions.</div>`
    : "";
  return `<div class="et-report">
  <div class="et-muted">${base ? "Baseline · " + safe(runLabel(base)) + "<br>Candidate · " : ""}${safe(runLabel(run))}</div>
  <div class="et-numbers">${tile("Pass rate", percent(a.passRate), percent(b?.passRate))}${tile("Failed / errors", a.failed + " / " + a.errors, b?.failed + " / " + b?.errors)}${tile("P95 latency", ms(a.p95Ms), ms(b?.p95Ms))}${tile("Known cost", usd(a.costUsd), usd(b?.costUsd))}</div>
  ${changes}<div class="et-muted">${a.passed} of ${a.total} passed · ${a.retries} retries · Cost available for ${a.priced} of ${a.total} tests${b ? ` (baseline ${b.priced} of ${b.total})` : ""}</div>
  ${plot(a, b)}<h3>Scenarios</h3>
  ${rows
    .map((row) => {
      const before =
        base && row.baseIndex != null ? base.results[row.baseIndex] : null;
      const after =
        row.candidateIndex != null ? run.results[row.candidateIndex] : null;
      const tone = ["Regression", "Error", "Failed"].includes(row.change)
        ? "et-bad"
        : ["Fixed", "Passed"].includes(row.change)
          ? "et-good"
          : "";
      return `<details ${expand ? "open" : ""} data-et-kind="${row.change}"><summary><div><strong>${safe(row.name)}</strong>
    <span class="et-muted">${base ? (row.before || "—") + " → " + (row.after || "—") : ms(peak(after)) + " peak"}</span><span class="${tone}">${row.change}</span></div></summary>
    ${row.fields?.length ? '<div class="et-muted">Changed fields · ' + safe(row.fields.join(", ")) + "</div>" : ""}
    <div class="et-pair">${detail(before, "Baseline")}${detail(after, base ? "Candidate" : "Result")}</div></details>`;
    })
    .join("")}</div>`;
}
export function reportHTML(run, baseline = null) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>EchoTest · ${safe(run.name || "Results")}</title><style>body{margin:3% auto;width:92%;max-width:960px;font:14px system-ui,sans-serif;color:#132b41} ${css}</style></head><body><h1>EchoTest · ${baseline ? "Run comparison" : "Test report"}</h1>${body(run, baseline, true)}</body></html>`;
}
function saveReport(html) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([html], { type: "text/html;charset=utf-8" }),
  );
  link.download = "echotest.html";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
function printReport(html) {
  const frame = document.createElement("iframe");
  frame.title = "Printable report";
  frame.style.cssText =
    "position:fixed;top:0;left:-200%;height:1px;width:900px;border:0";
  frame.onload = () => {
    frame.contentWindow.addEventListener(
      "afterprint",
      () => setTimeout(() => frame.remove(), 500),
      { once: true },
    );
    frame.contentWindow.print();
  };
  frame.srcdoc = html;
  document.body.append(frame);
  setTimeout(() => frame.remove(), 120000);
}
export function openReports(runs = []) {
  const history = runs.slice();
  const d = document.createElement("dialog");
  d.className = "et-comparison";
  d.setAttribute("aria-label", "Reports and comparisons");
  d.innerHTML = `<style>${css}</style>
  <div class="et-heading"><h2>Reports & comparisons</h2><button type="button" aria-label="Close reports">Close</button></div>
  <div class="et-form"><label>Baseline<select id="et-base"></select></label>
  <label>Candidate<select id="et-run"></select></label></div>
  <div class="et-actions"><button type="button" id="et-import">Import JSON</button>
  <input type="file" hidden accept=".json" id="et-file">
  <button type="button" id="et-save">Download HTML</button><button type="button" id="et-print">Print / Save PDF</button></div>
  <p>Exports include full transcripts. Imported reports stay here until you close this window.</p>
  <p class="bad" role="alert"></p><div id="et-body"></div>`;
  document.body.append(d);
  const q = (selector) => d.querySelector(selector);
  const a = q("#et-run"),
    b = q("#et-base");
  const options = (selected, base) => {
    const list = history
      .map(
        (r, i) =>
          `<option value="${i}">#${history.length - i} · ${safe(runLabel(r))}</option>`,
      )
      .join("");
    a.innerHTML = list;
    b.innerHTML = '<option value="-1">No comparison</option>' + list;
    a.value = String(selected);
    b.value = String(base);
  };
  const draw = () => {
    q('[role="alert"]').textContent = "";
    const run = history[a.value],
      base = history[b.value];
    q("#et-save").disabled = q("#et-print").disabled = !run;
    if (!run) {
      q("#et-body").textContent = "Run a suite or import a report to start.";
      return;
    }
    q("#et-body").innerHTML = body(run, base);
    const list = [...d.querySelectorAll("[data-et-kind]")];
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Filter scenarios");
    select.add(new Option("All scenarios", ""));
    for (const status of new Set(list.map((el) => el.dataset.etKind)))
      select.add(new Option(status, status));
    select.onchange = () => {
      for (const el of list)
        el.hidden = !!select.value && el.dataset.etKind !== select.value;
    };
    q(".et-report h3:last-of-type").append(select);
  };
  q(".et-heading button").onclick = () => d.close();
  d.onclose = () => d.remove();
  a.onchange = () => {
    if (a.value === b.value) b.value = "-1";
    draw();
  };
  b.onchange = () => {
    if (a.value === b.value) b.value = "-1";
    draw();
  };
  const file = q("#et-file");
  q("#et-import").onclick = () => file.click();
  file.onchange = async () => {
    try {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 25 * 1024 * 1024)
        throw Error("Select a report up to 25 MB.");
      const parsed = JSON.parse(await f.text());
      validateReport(parsed);
      body(parsed);
      const previous = Number(a.value);
      history.unshift(parsed);
      options(0, history.length > 1 ? previous + 1 : -1);
      draw();
    } catch (e) {
      q('[role="alert"]').textContent = e.message;
    } finally {
      file.value = "";
    }
  };
  const html = () => reportHTML(history[a.value], history[b.value]);
  q("#et-save").onclick = () => saveReport(html());
  q("#et-print").onclick = () => printReport(html());
  options(0, history.length > 1 ? 1 : -1);
  draw();
  d.showModal();
  return d;
}
