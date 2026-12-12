import {
  panel,
  rankModels,
  esc,
  money,
  ms,
  eachAttempt,
} from "./leaderboard.mjs";
export function forecast(entry, volume, trim = 0) {
  const attempts = entry.run.results.flatMap(eachAttempt);
  const spans = attempts
    .flatMap((a) => a.spans || [])
    .filter((x) => x.name !== "judge");
  const metered = spans.filter(
    (p) => Number.isFinite(p.inputTokens) && Number.isFinite(p.outputTokens),
  );
  const input = metered.reduce((n, p) => n + p.inputTokens, 0);
  const output = metered.reduce((n, p) => n + p.outputTokens, 0);
  const successes = entry.run.results
    .flatMap((r) => r.samples ?? [r])
    .filter((x) => x.status === "Passed" || x.status === "Flaky").length;
  const monthly =
    entry.fullCost === null ? null : (entry.fullCost * volume) / entry.samples;
  const average =
    successes && entry.fullCost !== null ? entry.fullCost / successes : null;
  const total = attempts.reduce((n, a) => n + a.times.length, 0);
  return {
    input,
    output,
    priced: metered.length,
    total,
    successes,
    monthly,
    average,
    saved:
      total && metered.length === total
        ? Math.round((((input * trim) / 100) * volume) / entry.samples)
        : null,
  };
}
export function promptHints(run) {
  const hints = [];
  for (const r of run.results) {
    const turns = r.scenario.turns || [],
      unique = new Set(turns.map((x) => x.toLowerCase().trim()));
    const reasons = [];
    if (unique.size < turns.length)
      reasons.push(
        "Repeated customer prompts. Keep repetitions needed for the test.",
      );
    if (turns.some((t) => t.length > 500))
      reasons.push(
        "Long input. Remove redundant examples and repeat instructions only when needed.",
      );
    if (r.attempts > (r.samples?.length ?? 1))
      reasons.push(
        "Retries add traffic. Check the failing turn before increasing retries.",
      );
    if (turns.length > 2)
      reasons.push(
        "Review whether consecutive questions can share a turn. Preserve any intermediate checks.",
      );
    if (reasons.length) hints.push({ name: r.scenario.name, reasons });
  }
  return hints;
}
export function open(ctx) {
  const { d, q, runs, base, selected } = panel(
    ctx,
    "Cost optimizer",
    `<div class="an-fields">
 <label>Conversations / month<input type="number" min="1" max="1000000000" value="10000"></label>
 <label>Monthly budget · USD<input type="number" min="0" step="any" value="100"></label>
 <label>Minimum pass %<input type="number" min="0" max="100" value="90" step="any"></label>
 <label>Shorten input %<input type="number" min="0" max="100" step="any" value="10"></label>
 </div><div class="an-forecast" aria-live="polite"></div>`,
  );
  const render = () => {
    const inputs = [...d.querySelectorAll("input")],
      out = q(".an-forecast");
    if (inputs.some((i) => !i.value || !i.validity.valid)) {
      out.textContent = "Check the forecast inputs.";
      return;
    }
    const [volume, budget, minimum, trim] = inputs.map((i) => i.valueAsNumber);
    const run = selected(),
      { eligible, excluded } = rankModels(run, runs, "cost");
    const entries = eligible.map((e) => ({
      ...e,
      ...forecast(e, volume, trim),
    }));
    const a = entries.find((e) => e.run === run);
    if (!a) {
      out.textContent = "No valid reference run.";
      return;
    }
    const best = entries
      .filter(
        (x) =>
          x.average !== null && x.passRate >= minimum && !x.errors && !x.flaky,
      )
      .sort((x, y) => x.average - y.average)[0];
    const hints = promptHints(run);
    const alert =
      a.monthly === null
        ? "Incomplete pricing. Budget status unavailable."
        : a.monthly > budget
          ? `Budget exceeded by ${money(a.monthly - budget)} per month.`
          : `Within budget by ${money(budget - a.monthly)} per month.`;
    out.innerHTML = `<div class="an-metrics"><div>Monthly projection<strong>${money(a.monthly)}</strong></div><div>Cost / success<strong>${money(a.average)}</strong></div><div>Known spend<strong>${money(a.costUsd)}</strong></div></div>
  <p class="${a.monthly === null || a.monthly > budget ? "bad" : "good"}">${alert}</p>
  <p>${a.samples} scheduled conversations · ${a.successes} eventual successes · ${a.retries} extra attempts · first-try 95% interval ${a.confidence95 ? a.confidence95.join("–") + "%" : "unavailable"}. ${a.samples < 30 ? "Small sample. Repeat the suite for more evidence." : ""}</p>
  <h3>Token usage</h3><p>${a.input.toLocaleString()} input · ${a.output.toLocaleString()} output · ${a.priced} of ${a.total} completed turns measured.</p>
  <p>${a.saved === null ? "Collect prompt and completion token counts on all turns to model prompt savings." : `Reducing input by ${trim}% would save about ${a.saved.toLocaleString()} input tokens per month at this traffic mix.`}</p>
  <h3>Model comparison</h3><p>${best ? `Lowest observed cost per success meeting your pass threshold without errors or flakes: ${esc(best.run.name)} · ${money(best.average)}.` : "No fully priced, stable run meets the pass threshold."}</p>
  <div class="an-scroll"><table><thead><tr><th>Agent</th><th>Pass</th><th>P95</th><th>Per success</th><th>Monthly</th></tr></thead><tbody>${entries.map((x) => `<tr><td>${esc(x.label)}</td><td>${x.passRate}%</td><td>${ms(x.p95Ms)}</td><td>${money(x.average)}</td><td>${money(x.monthly)}</td></tr>`).join("")}</tbody></table></div>
  <p>${excluded.length} unmatched runs omitted. Forecasts use recorded agent costs including retries, assuming the same traffic mix and pricing. Judge, hosting and unreported charges are excluded. Missing prices prevent projection.</p>
  <h3>Prompt and turn review</h3>
  ${hints.map((h) => `<p><strong>${esc(h.name)}</strong> · ${h.reasons.join(" ")}</p>`).join("") || "<p>No obvious duplicate prompts, long prompts, retries or extended conversations detected.</p>"}
  <p>These are heuristics. Test edits on a copy and verify behavior before using a shorter prompt.</p>`;
  };
  base.onchange = d.oninput = render;
  render();
  return d;
}
