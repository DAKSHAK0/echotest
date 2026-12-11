// Pure comparisons and portable, script-free reports. Browser-only actions live at the end.
const statuses = ["Passed", "Failed", "Error", "Flaky"];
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
// A recovered retry in a legacy run can still carry a Passed label.
export function unstable(r) {
  return (
    r.status === "Flaky" ||
    (r.status === "Passed" &&
      Boolean(
        (r.firstStatus && r.firstStatus !== "Passed") ||
        r.priorAttempts?.length ||
        r.samples?.some(
          (s) =>
            s.status !== "Passed" ||
            (s.firstStatus && s.firstStatus !== "Passed"),
        ),
      ))
  );
}
function statusOf(r) {
  return unstable(r) ? "Flaky" : r.status;
}
const samplesOf = (r) => r.samples ?? [r];
const triesOf = (r) => [...(r.priorAttempts ?? []), ...samplesOf(r)];
function peak(result) {
  if (!result) return null;
  const times = triesOf(result).flatMap((x) => x.times);
  return times.length ? Math.max(...times) : null;
}
const runLabel = (run) =>
  [
    run.name || "Agent",
    run.date ? new Date(run.date).toLocaleString() : "Sample run",
    run.demo || run.date === null ? "Simulated" : null,
  ]
    .filter(Boolean)
    .join(" · ");

function validAttempt(r) {
  return (
    statuses.includes(r?.status) &&
    (r.firstStatus === undefined || statuses.includes(r.firstStatus)) &&
    (r.attempts === undefined ||
      (Number.isInteger(r.attempts) && r.attempts >= 1 && r.attempts <= 400)) &&
    (r.costUsd == null || finite(r.costUsd)) &&
    (r.failureTypes === undefined ||
      (Array.isArray(r.failureTypes) &&
        r.failureTypes.every((k) => typeof k === "string"))) &&
    Array.isArray(r.times) &&
    r.times.length <= 100 &&
    r.times.every(finite)
  );
}
export function validateReport(run) {
  if (run?.schemaVersion !== undefined && run.schemaVersion !== 2)
    throw Error(
      "Unsupported report schema version. Use version 2 or a legacy unversioned report.",
    );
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
      !validAttempt(r) ||
      (r.samples !== undefined &&
        (!Array.isArray(r.samples) ||
          !r.samples.length ||
          r.samples.length > 100 ||
          !r.samples.every(validAttempt))) ||
      (r.priorAttempts !== undefined &&
        (!Array.isArray(r.priorAttempts) ||
          r.priorAttempts.length > 300 ||
          !r.priorAttempts.every(validAttempt))) ||
      (r.samples &&
        r.attempts !== undefined &&
        r.attempts !== r.samples.length + (r.priorAttempts?.length ?? 0)) ||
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
  return run;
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
// Wilson score bounds for first-attempt success, expressed as percentages.
function interval(passed, n) {
  if (!n) return null;
  const z = 1.95996398454,
    p = passed / n,
    denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const distance =
    (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
  return [
    round(100 * Math.max(0, center - distance)),
    round(100 * Math.min(1, center + distance)),
  ];
}
export function summarizeRun(run) {
  return stats(validateReport(run).results);
}
function stats(results) {
  const samples = results.flatMap(samplesOf);
  const attempts = sum(results.map((r) => r.attempts ?? triesOf(r).length));
  const tries = results.flatMap(triesOf);
  const times = tries.flatMap((r) => r.times).sort((a, b) => a - b);
  const firstStatuses = samples
    .map(
      (r) =>
        r.firstStatus ??
        r.priorAttempts?.[0]?.status ??
        ((r.attempts ?? 1) > 1 ? null : r.status),
    )
    .filter(Boolean);
  const firstPassed = firstStatuses.filter((s) => s === "Passed").length;
  const flaky = results.filter(unstable).length;
  const failureTypes = new Map();
  for (const tr of tries) {
    if (tr.status === "Passed") continue;
    const types = tr.failureTypes?.length
      ? [...tr.failureTypes]
      : Array.isArray(tr.checks)
        ? tr.checks
            .filter((c) => c && !c.ok)
            .map((c) => String(c.failureType ?? "assertion"))
        : [];
    if (tr.status === "Error" && !types.length)
      types.push(tr.transient ? "transient error" : "error");
    if (!types.length && tr.status === "Failed") types.push("assertion");
    for (const type of new Set(types))
      failureTypes.set(type, (failureTypes.get(type) || 0) + 1);
  }
  const costs = results.map((r) => r.costUsd).filter(finite);
  const passed = results.filter((r) => statusOf(r) === "Passed").length;
  const errors = results.filter((r) => r.status === "Error").length;
  const percentile = (p) => times[Math.ceil(times.length * p) - 1] ?? null;
  return {
    total: results.length,
    passed,
    failed: results.length - passed - errors - flaky,
    flaky,
    samples: samples.length,
    attempts,
    firstPassed,
    firstObserved: firstStatuses.length,
    firstPassRate: firstStatuses.length
      ? round((100 * firstPassed) / firstStatuses.length)
      : null,
    confidence95: interval(firstPassed, firstStatuses.length),
    failureTypes: Object.fromEntries(failureTypes),
    errors,
    passRate: round((100 * passed) / results.length),
    turns: times.length,
    avgMs: times.length ? round(sum(times) / times.length) : null,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    maxMs: percentile(1),
    costUsd: costs.length ? sum(costs) : null,
    priced: costs.length,
    retries: attempts - samples.length,
  };
}
function diffRow(before, after, baseIndex, candidateIndex) {
  const earlier = before ? statusOf(before) : null;
  const latest = after ? statusOf(after) : null;
  const fields =
    before && after ? changedKeys(before.scenario, after.scenario) : [];
  let change = "Unchanged";
  if (!before) change = "Added";
  else if (!after) change = "Removed";
  else if (fields.length) change = "Changed";
  else if (earlier !== latest)
    change =
      earlier === "Passed"
        ? "Regression"
        : latest === "Passed"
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
    before: earlier,
    after: latest,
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
  const comparable = used.size - count("Changed");
  return {
    schemaVersion: 2,
    coverage: comparable / before.length,
    complete: comparable === before.length,
    baseline: stats(before),
    candidate: stats(after),
    regressions: count("Regression"),
    fixes: count("Fixed"),
    added: count("Added"),
    removed: count("Removed"),
    changed: count("Changed"),
    comparable,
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
.et-report .et-attempts{margin:8px 0}.et-report .et-attempts ol{padding-left:22px;margin:2px 0 5px}.et-report .et-issues{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.et-report .et-issues span{padding:3px 8px;color:#923627;background:#fff2ec;border-radius:6px;font-size:12px}
.et-report .et-detail ul{padding-left:16px;margin:8px 0}
@media(max-width:640px){
.et-report .et-numbers{grid-template-columns:repeat(2,minmax(0,1fr))}
.et-report .et-pair{display:block}.et-report .et-detail{margin-top:8px}
.et-report summary div{grid-template-columns:1fr auto}
.et-report summary strong{grid-column:1/-1}}
@media print{.et-report{print-color-adjust:exact;-webkit-print-color-adjust:exact}
.et-report h3,.et-report summary{break-after:avoid}.et-report .et-pair{display:block}
.et-report .et-detail,.et-report .et-plot{break-inside:avoid}.et-report summary strong::before{display:none}}`;

function reliability(a, b) {
  const interval = a.confidence95 ? a.confidence95.join("–") + "%" : "—";
  const issues = Object.entries(a.failureTypes).sort(([, x], [, y]) => y - x);
  return `<h3>Reliability</h3>
  <div><strong>${percent(a.firstPassRate)} first try</strong> · ${a.firstPassed} of ${a.firstObserved} observed samples · 95% interval ${interval}</div>
  <div class="et-muted">${a.samples} samples · ${a.attempts} attempts · ${a.flaky} flaky scenarios${b ? ` · Baseline ${percent(b.firstPassRate)} first try, ${b.flaky} flaky` : ""}</div>
  ${issues.length ? `<div class="et-issues">${issues.map(([type, count]) => `<span>${safe(type)} × ${count}</span>`).join("")}</div>` : ""}`;
}
function sampleDetails(r) {
  if (!(r.samples?.length > 1 || r.attempts > 1)) return "";
  const a = stats([r]);
  const log = (list, title) =>
    list?.length
      ? `<div class="et-muted">${title}</div><ol>${list.map((item) => `<li>${item.firstStatus && item.firstStatus !== item.status ? safe(item.firstStatus) + " → " : ""}${item.status} · ${ms(item.times.length ? Math.max(...item.times) : null)} peak${item.failureTypes?.length ? " · " + safe(item.failureTypes.join(", ")) : ""}${item.error ? " · " + safe(item.error) : ""}</li>`).join("")}</ol>`
      : "";
  return `<div class="et-attempts"><strong>${percent(a.firstPassRate)} first try</strong> · ${a.samples} samples · ${a.retries} retries${a.confidence95 ? " · 95% interval " + a.confidence95.join("–") + "%" : ""}
 ${log(r.samples, "Samples")}${log(r.priorAttempts, "Retried attempts")}</div>`;
}
function detail(r, label) {
  if (!r) return "";
  return `<div class="et-detail"><strong>${label} · ${safe(r.scenario.name)} · ${statusOf(r)}</strong>
  <div class="et-muted">${safe(r.scenario.language || "")} · ${ms(peak(r))} peak · ${usd(r.costUsd)} · ${Number.isInteger(r.attempts) ? r.attempts : 1} attempt(s)${finite(r.wer) ? " · " + percent(100 * r.wer) + " WER" : ""}</div>
  ${sampleDetails(r)}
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
    `<h3>Turn latency</h3><div class="et-muted">${b ? "Baseline (gray) → candidate (teal) · " : ""}${a.turns} completed turns across all attempts</div>` +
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
function body(run, base, expand = false, reviews = []) {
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
      after: statusOf(r),
      change: statusOf(r),
    }));
  const changes = diff
    ? `<div><strong class="et-bad">${diff.regressions} regressions</strong> · <strong class="et-good">${diff.fixes} fixed</strong> · ${diff.comparable} comparable · <strong class="${diff.complete ? "et-good" : "et-bad"}">${percent(diff.coverage * 100)} baseline coverage</strong></div>
    ${diff.complete ? "" : '<div class="et-bad">Incomplete comparison. One or more baseline tests changed or disappeared.</div>'}
    <div class="et-muted">${diff.added} added · ${diff.removed} removed · ${diff.changed} changed. Totals cover each whole run. Only unchanged tests count toward regressions.</div>`
    : "";
  return `<div class="et-report">
  <div class="et-muted">${base ? "Baseline · " + safe(runLabel(base)) + "<br>Candidate · " : ""}${safe(runLabel(run))}</div>
  <div class="et-numbers">${tile("Pass rate", percent(a.passRate), percent(b?.passRate))}${tile("Failed / errors", a.failed + " / " + a.errors, b?.failed + " / " + b?.errors)}${tile("P95 latency", ms(a.p95Ms), ms(b?.p95Ms))}${tile("Known cost", usd(a.costUsd), usd(b?.costUsd))}</div>
  ${changes}<div class="et-muted">${a.passed} of ${a.total} passed · ${a.retries} retries · Cost available for ${a.priced} of ${a.total} tests${b ? ` (baseline ${b.priced} of ${b.total})` : ""}</div>
  ${reliability(a, b)}
  ${plot(a, b)}<h3>Scenarios</h3>
  ${rows
    .map((row) => {
      const before =
        base && row.baseIndex != null ? base.results[row.baseIndex] : null;
      const after =
        row.candidateIndex != null ? run.results[row.candidateIndex] : null;
      const review = after && reviews[row.candidateIndex];
      const tone = ["Regression", "Error", "Failed", "Flaky"].includes(
        row.change,
      )
        ? "et-bad"
        : ["Fixed", "Passed"].includes(row.change)
          ? "et-good"
          : "";
      return `<details ${expand ? "open" : ""} data-et-index="${row.candidateIndex ?? ""}" data-et-kind="${row.change}"><summary><div><strong>${safe(row.name)}</strong>
    <span class="et-muted">${base ? (row.before || "—") + " → " + (row.after || "—") : ms(peak(after)) + " peak"}</span><span class="${tone}">${row.change}</span></div></summary>
    ${row.fields?.length ? '<div class="et-muted">Changed fields · ' + safe(row.fields.join(", ")) + "</div>" : ""}
    <div class="et-pair">${detail(before, "Baseline")}${detail(after, base ? "Candidate" : "Result")}</div>
    ${review && (review.verdict || review.note) ? `<div class="et-chat"><strong>Human review · ${safe(review.verdict || "Unrated")}</strong> ${safe(review.note || "")}</div>` : ""}</details>`;
    })
    .join("")}</div>`;
}
export function reportHTML(run, baseline = null, reviews = []) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>EchoTest · ${safe(run.name || "Results")}</title><style>body{margin:3% auto;width:92%;max-width:960px;font:14px system-ui,sans-serif;color:#132b41} ${css}</style></head><body><h1>EchoTest · ${baseline ? "Run comparison" : "Test report"}</h1>${body(run, baseline, true, reviews)}</body></html>`;
}
function saveReport(
  html,
  name = "echotest.html",
  type = "text/html;charset=utf-8",
) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([html], { type }));
  link.download = name;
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
  const notes = new Map();
  const d = document.createElement("dialog");
  d.className = "et-comparison";
  d.setAttribute("aria-label", "Reports and comparisons");
  d.innerHTML = `<style>${css}</style>
  <div class="et-heading"><h2>Reports & comparisons</h2><button type="button" aria-label="Close reports">Close</button></div>
  <div class="et-form"><label>Baseline<select id="et-base"></select></label>
  <label>Candidate<select id="et-run"></select></label></div>
  <div class="et-actions"><button type="button" id="et-import">Import JSON</button>
  <input type="file" hidden accept=".json" id="et-file">
  <button type="button" id="et-notes" disabled>Export reviews</button><button type="button" id="et-save">Download HTML</button><button type="button" id="et-print">Print / Save PDF</button></div>
  <p>HTML and PDF include transcripts and notes. Export your reviews before closing. Notes and imports stay in this dialog.</p>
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
    if (!notes.has(run))
      notes.set(
        run,
        run.results.map(() => ({ verdict: "", note: "" })),
      );
    const reviews = notes.get(run);
    const enable = () => {
      q("#et-notes").disabled = !reviews.some((r) => r.verdict || r.note);
    };
    enable();
    for (const el of list) {
      if (el.dataset.etIndex === "") continue;
      const review = reviews[Number(el.dataset.etIndex)];
      const box = document.createElement("div");
      box.className = "et-review";
      box.innerHTML =
        '<label>Candidate review<select><option value="">Unrated</option><option>Correct</option><option>Incorrect</option><option>Uncertain</option></select></label><label>Reviewer note<textarea rows="2" maxlength="2000" placeholder="Add evidence or next steps"></textarea></label>';
      const verdict = box.querySelector("select"),
        note = box.querySelector("textarea");
      verdict.value = review.verdict;
      note.value = review.note;
      verdict.onchange = () => {
        review.verdict = verdict.value;
        enable();
      };
      note.oninput = () => {
        review.note = note.value;
        enable();
      };
      el.append(box);
    }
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
  q("#et-notes").onclick = () => {
    const run = history[a.value];
    const reviews = notes.get(run).flatMap(({ verdict, note }, i) => {
      if (!verdict && !note) return [];
      const { scenario } = run.results[i];
      const status = statusOf(run.results[i]);
      return [
        {
          scenarioId: scenario.id ?? null,
          name: scenario.name,
          status,
          verdict: verdict || "Unrated",
          note,
        },
      ];
    });
    saveReport(
      JSON.stringify(
        {
          schemaVersion: 2,
          kind: "human-reviews",
          agent: run.name ?? null,
          date: run.date ?? null,
          reviews,
        },
        null,
        2,
      ),
      "echotest-reviews.json",
      "application/json",
    );
  };
  const html = () =>
    reportHTML(history[a.value], history[b.value], notes.get(history[a.value]));
  q("#et-save").onclick = () => saveReport(html());
  q("#et-print").onclick = () => printReport(html());
  options(0, history.length > 1 ? 1 : -1);
  draw();
  d.showModal();
  return d;
}
