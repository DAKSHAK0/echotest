import { compareRuns } from "../reports.mjs";
import { evaluateWithRetry, validate } from "../engine.mjs";
export const esc = (x) =>
  String(x)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const money = (x) =>
  Number.isFinite(x)
    ? x.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 7,
      })
    : "—";
export const ms = (x) =>
  Number.isFinite(x) ? Number(x.toFixed(2)) + " ms" : "—";
export const eachAttempt = (r) => [
  ...(r.priorAttempts || []),
  ...(r.samples || [r]),
];
export const runTitle = (r) =>
  [
    r.name || "Agent",
    r.demo || !r.date ? "Simulated" : "Live",
    r.date && new Date(r.date).toLocaleString(),
  ]
    .filter(Boolean)
    .join(" · ");
export function panel(ctx, title, body) {
  const runs = Array.from(new Set([ctx.current, ...ctx.runs].filter(Boolean)));
  const d = document.createElement("dialog");
  d.className = "et-analysis";
  d.setAttribute("aria-label", title);
  d.innerHTML = `<div class="an-top"><h2>${title}</h2><button aria-label="Close analysis">Close</button></div>
 <label>Reference run<select class="an-base"></select></label>${body}<p role="alert"></p>`;
  const q = (s) => d.querySelector(s),
    base = q(".an-base");
  const refresh = () => {
    base.replaceChildren(
      ...runs.map(
        (r, i) => new Option("#" + (runs.length - i) + " · " + runTitle(r), i),
      ),
    );
  };
  refresh();
  q(".an-top button").onclick = () => d.close();
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  return {
    d,
    runs,
    q,
    base,
    refresh,
    selected: () => runs[Number(base.value)],
  };
}
export function modelList(text) {
  const models = text
    .trim()
    .split(/\r?\n/)
    .filter((row) => row.trim())
    .map((row) => {
      const parts = row.split(",").map((x) => x.trim());
      if (
        !parts[0] ||
        ![1, 3].includes(parts.length) ||
        parts.slice(1).some((x) => !x || !Number.isFinite(+x) || +x < 0)
      )
        throw Error("Use one model ID per line. Add both prices or neither.");
      return {
        model: parts[0],
        inputPrice: parts.length === 3 ? +parts[1] : undefined,
        outputPrice: parts.length === 3 ? +parts[2] : undefined,
      };
    });
  if (
    models.length < 2 ||
    models.length > 8 ||
    new Set(models.map((m) => m.model)).size !== models.length
  )
    throw Error("Enter 2–8 unique model IDs.");
  return models;
}
export function rankModels(base, runs, order = "accuracy") {
  const eligible = [],
    excluded = [];
  for (const r of runs) {
    const label = runTitle(r);
    try {
      const diff = compareRuns(base, r);
      const reason =
        !!(base.demo || !base.date) !== !!(r.demo || !r.date)
          ? "Different simulation mode"
          : !diff.complete || diff.added
            ? "Different test suite"
            : diff.rows.some(
                  (row) =>
                    (base.results[row.baseIndex].samples?.length || 1) !==
                    (r.results[row.candidateIndex].samples?.length || 1),
                )
              ? "Different repeat counts"
              : base.benchmarkPolicy !== r.benchmarkPolicy &&
                  base.benchmarkPolicy &&
                  r.benchmarkPolicy
                ? "Different retry settings"
                : null;
      if (reason) {
        excluded.push({ label, reason });
        continue;
      }
      const s = diff.candidate;
      const complete = r.results.every((x) =>
        eachAttempt(x).every(
          (a) =>
            a.status !== "Error" &&
            Number.isFinite(a.costUsd) &&
            (!a.spans?.length ||
              a.spans
                .filter((p) => p.name !== "judge")
                .every((p) => Number.isFinite(p.costUsd))),
        ),
      );
      eligible.push({
        run: r,
        label,
        ...s,
        fullCost: complete ? s.costUsd : null,
      });
    } catch (e) {
      excluded.push({ label, reason: e.message });
    }
  }
  const val = (x) => x ?? Infinity;
  const sorters = {
    accuracy: (a, b) => b.passRate - a.passRate,
    latency: (a, b) => val(a.p95Ms) - val(b.p95Ms),
    cost: (a, b) => val(a.fullCost) - val(b.fullCost),
  };
  eligible.sort(
    (a, b) =>
      sorters[order](a, b) ||
      sorters.accuracy(a, b) ||
      a.flaky - b.flaky ||
      sorters.latency(a, b) ||
      sorters.cost(a, b),
  );
  return { eligible, excluded };
}
export function open(ctx) {
  const { q, d, runs, base, refresh, selected } = panel(
    ctx,
    "Model leaderboard",
    `
  <label>Rank by<select class="an-order"><option value="accuracy">Pass rate</option><option value="latency">Lowest P95 latency</option><option value="cost">Lowest suite cost</option></select></label>
  <div class="an-ranking"></div>
  <details class="an-setup"><summary>Benchmark multiple models</summary>
  <p>Choose an OpenAI-compatible chat endpoint in agent settings. The current suite runs sequentially against each listed model. Include optional input and output prices in USD per million tokens.</p>
  <label>Model ID, input price, output price<textarea rows="4" placeholder="model-a, 1, 3&#10;model-b, 2, 4"></textarea></label>
  <button class="an-start">Run benchmark</button><p role="status"></p></details>`,
  );
  const render = () => {
    const { eligible, excluded } = rankModels(
      selected(),
      runs,
      q(".an-order").value,
    );
    q(".an-ranking").innerHTML =
      `<p>${eligible.length} comparable runs · Same scenarios and repeat counts. Pass rate measures test success. Ties favor reliability, then speed and cost.</p>
  <div class="an-scroll"><table><thead><tr><th>Rank · Agent</th><th>Pass rate</th><th>First try</th><th>Flaky</th><th>P95</th><th>Suite cost</th></tr></thead><tbody>
  ${eligible.map((r, i) => `<tr><td>${i + 1}. ${esc(r.label)}</td><td>${r.passRate}%</td><td>${r.firstPassRate == null ? "—" : r.firstPassRate + "%"}</td><td>${r.flaky}</td><td>${ms(r.p95Ms)}</td><td>${money(r.fullCost)}</td></tr>`).join("")}</tbody></table></div>
  <p>Missing or partial costs and missing latencies sort last. Check error counts in reports before choosing a model. Earlier runs can have unknown retry policies.</p>
  ${excluded.length ? `<details><summary>${excluded.length} excluded runs</summary>${excluded.map((x) => `<p>${esc(x.label)} · ${esc(x.reason)}</p>`).join("")}</details>` : ""}`;
  };
  base.onchange = q(".an-order").onchange = render;
  const start = q(".an-start"),
    status = q("[role=status]"),
    err = q("[role=alert]");
  let ctrl;
  d.addEventListener("close", () => ctrl?.abort());
  start.onclick = async () => {
    if (ctrl) {
      ctrl.abort();
      return;
    }
    err.textContent = "";
    status.textContent = "";
    try {
      const cfg = ctx.cfg;
      if (!cfg?.url || cfg.type !== "chat")
        throw Error("Connect a chat endpoint in agent settings first.");
      const models = modelList(q("textarea").value),
        suite = validate(structuredClone(ctx.suite));
      if (suite.some((s) => s.audio))
        throw Error("Use a text-only suite for chat benchmarks.");
      if (suite.some((s) => s.reference) && !ctx.ai)
        throw Error("Configure the reference judge first.");
      const max =
        suite.reduce((n, s) => n + s.turns.length + (s.reference ? 1 : 0), 0) *
        models.length *
        (cfg.repeat || 1) *
        (1 + (cfg.retries || 0));
      if (
        !confirm(
          `Send the active suite to ${new URL(cfg.url).host} for ${models.length} models? Up to ${max} requests including any judge calls. Charges and real actions may occur.`,
        )
      )
        return;
      ctrl = new AbortController();
      start.textContent = "Stop benchmark";
      for (const m of models) {
        const results = [];
        for (const s of suite) {
          ctrl.signal.throwIfAborted();
          status.textContent = `${m.model} · ${results.length + 1}/${suite.length}`;
          results.push(
            await evaluateWithRetry(
              s,
              { ...cfg, ...m, ai: ctx.ai },
              ctrl.signal,
            ),
          );
        }
        ctrl.signal.throwIfAborted();
        const run = {
          schemaVersion: 2,
          name: m.model,
          date: new Date().toISOString(),
          demo: false,
          results,
          benchmarkPolicy: JSON.stringify([
            cfg.retries || 0,
            cfg.retryOn || "transient",
          ]),
        };
        ctx.addRun(run);
        runs.unshift(run);
        refresh();
        render();
      }
      status.textContent =
        "Benchmark complete. Open run history for transcripts.";
    } catch (e) {
      status.textContent = "";
      err.textContent = ctrl?.signal.aborted
        ? "Stopped. Completed runs are retained."
        : e.message;
    } finally {
      ctrl = null;
      start.textContent = "Run benchmark";
    }
  };
  render();
  return d;
}
