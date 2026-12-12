import { evaluate, validate, endpoint } from "../engine.mjs";
import { maskText, modelJSON, studioDialog } from "./replay.mjs";

function evidenceFor(result) {
  return [
    ...(result.error ? [String(result.error)] : []),
    ...(result.checks || []).filter((c) => !c.ok).map((c) => String(c.label)),
  ].map(maskText);
}
export function diagnose(result) {
  const evidence = evidenceFor(result);
  const kinds = new Set(
    result.checks?.filter((c) => !c.ok).map((c) => c.failureType),
  );
  const reasons = [],
    changes = [];
  if (result.status === "Error")
    reasons.push(
      "The runner encountered an error. Check credentials, endpoint format and timeouts before editing instructions.",
    );
  if (kinds.has("latency"))
    reasons.push(
      "A response exceeded the time limit. Compare network and model timings. A prompt change alone may have little effect.",
    );
  if (kinds.has("wer"))
    reasons.push(
      "The transcription differed from the reference. Inspect audio quality, language and speech recognition.",
    );
  if (kinds.has("tool") || kinds.has("outcome")) {
    reasons.push(
      "A requested action or its outcome could not be verified. Check the adapter logs.",
    );
    changes.push(
      "Confirm an action only after the matching tool reports success. Otherwise explain what remains pending.",
    );
  }
  if (kinds.has("number") || kinds.has("intent") || kinds.has("judge")) {
    reasons.push(
      "A fact, commitment or expected meaning was missing or unsupported.",
    );
    changes.push(
      "Check current policy and verified records before giving a time, price or commitment. Ask for clarification when evidence is missing.",
    );
  }
  if (kinds.has("exclude")) {
    reasons.push("The response contained prohibited wording.");
    changes.push(
      "Avoid these prohibited expressions: " +
        JSON.stringify((result.scenario?.exclude || []).map(maskText)) +
        ". Describe only verified outcomes and give a next step.",
    );
  }
  if (
    kinds.has("include") ||
    kinds.has("regex") ||
    kinds.has("exact") ||
    kinds.has("json")
  ) {
    reasons.push(
      "The response failed a wording or format check. Review whether the test is overly narrow.",
    );
    changes.push(
      "Follow the documented response format and use approved terminology while keeping answers factual.",
    );
  }
  if (!reasons.length)
    reasons.push(
      evidence.length
        ? "Review the failed checks against the conversation."
        : "No failing checks in the recorded response. Review earlier attempts for instability.",
    );
  return { cause: reasons.join(" "), patch: changes.join("\n"), evidence };
}

export function promptDiff(before, after) {
  const a = before ? before.split("\n") : [],
    b = after ? after.split("\n") : [];
  let start = 0,
    end = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  while (
    end < Math.min(a.length, b.length) - start &&
    a.at(-1 - end) === b.at(-1 - end)
  )
    end++;
  return [
    ...a.slice(0, start).map((x) => "  " + x),
    ...a.slice(start, a.length - end).map((x) => "- " + x),
    ...b.slice(start, b.length - end).map((x) => "+ " + x),
    ...a.slice(a.length - end).map((x) => "  " + x),
  ].join("\n");
}

export async function explainFailure(result, ai, signal) {
  const evidence = evidenceFor(result);
  const transcript = result.messages.map((m) => ({
    role: m.role,
    content: maskText(m.content).slice(0, 2000),
  }));
  const answer = await modelJSON(
    ai,
    `Diagnose the recorded failure using only the evidence. Identify a plausible cause and uncertainty. Suggest a short system instruction to append. Keep the tests unchanged. Never recommend evading a check or fabricating an action. If a prompt is irrelevant, use an empty patch. Return {"cause":"...","patch":"..."}.`,
    { evidence, transcript },
    signal,
  );
  if (
    typeof answer?.cause !== "string" ||
    !answer.cause.trim() ||
    typeof answer.patch !== "string" ||
    answer.cause.length > 3000 ||
    answer.patch.length > 3000
  )
    throw Error("Invalid AI diagnosis.");
  return {
    cause: maskText(answer.cause),
    patch: maskText(answer.patch),
    evidence,
  };
}

export async function trial(scenario, before, after, cfg, ai, signal) {
  if (!cfg?.url || cfg.type !== "chat" || !cfg.model)
    throw Error(
      "Connect a chat completions agent to test system instructions.",
    );
  endpoint(cfg.url);
  if (scenario.audio)
    throw Error("Only text conversations can run prompt trials.");
  if (!after.trim() || after.trim() === before.trim())
    throw Error("Change the candidate prompt first.");
  if (before.length > 10000 || after.length > 10000)
    throw Error("Limit prompts to 10,000 characters.");
  if (scenario.reference && !ai?.url)
    throw Error("This test requires an AI reviewer.");
  validate([scenario]);
  const runs = [];
  for (const [label, systemPrompt] of [
    ["Before", before],
    ["After", after],
  ]) {
    signal?.throwIfAborted();
    const result = await evaluate(
      scenario,
      { ...cfg, ai, systemPrompt },
      signal,
    );
    if (result.status === "Error")
      throw Error(label + " trial failed: " + result.error);
    runs.push({
      date: new Date().toISOString(),
      name: (cfg.name || cfg.model) + " · " + label,
      results: [result],
      demo: false,
    });
  }
  return runs;
}

export function open(ctx) {
  const { d, q, bind, status } = studioDialog(
    "Failure diagnosis",
    `
 <p>Inspect a failure from the selected run. Suggestions are hypotheses. No prompt or test is changed automatically.</p>
 <label>Scenario<select class="cases"></select></label>
 <pre class="evidence"></pre>
 <div class="ai-actions"><button class="local">Local diagnosis</button><button class="explain">Ask AI reviewer</button></div>
 <h3>Likely cause</h3><p class="cause"></p>
 <label>Current system prompt<textarea class="before" rows="3" maxlength="10000" placeholder="Paste the staging system prompt or leave blank for none."></textarea></label>
 <label>Candidate system prompt<textarea class="after" rows="4" maxlength="10000"></textarea></label>
 <h3>Prompt changes</h3><pre class="changes"></pre>
 <p>Use a staging chat model with real actions disabled. One fresh conversation per version. Runs can vary. After a passing trial you can apply the candidate to chat tests until reload.</p>
 <div class="ai-actions"><button class="trial primary">Test both prompts</button><button class="save" disabled>Save both runs</button><button class="apply" disabled>Apply for this session</button></div>
 <pre class="comparison" hidden></pre>`,
  );
  const results =
    ctx.current?.results?.filter((r) => r.status !== "Passed") || [];
  if (!results.length) {
    q("fieldset").hidden = true;
    status.textContent =
      "No failures in this run. Open a run with failed checks or errors.";
    return;
  }
  const cases = q(".cases"),
    before = q(".before"),
    after = q(".after");
  before.value = ctx.cfg?.systemPrompt || "";
  results.forEach((r, i) => cases.add(new Option(r.scenario.name, String(i))));
  const selected = () => results[Number(cases.value)];
  let runs = null,
    patch = "",
    edited = false;
  function changes() {
    runs = null;
    q(".save").disabled = true;
    q(".apply").disabled = true;
    q(".comparison").hidden = true;
    q(".changes").textContent =
      promptDiff(before.value, after.value) || "No changes";
  }
  function combine() {
    after.value = [before.value, patch].filter(Boolean).join("\n");
    changes();
  }
  function render(data) {
    q(".cause").textContent = data.cause;
    q(".evidence").textContent =
      data.evidence.join("\n") || "No failed checks in the final attempt.";
    edited = false;
    patch = data.patch;
    combine();
  }
  function local() {
    render(diagnose(selected()));
    status.textContent = "";
  }
  cases.onchange = local;
  local();
  before.oninput = () => (edited ? changes() : combine());
  after.oninput = () => {
    edited = true;
    changes();
  };
  bind(".local", local);
  bind(".explain", async (signal) => {
    if (!ctx.ai?.url) throw Error("Connect a reviewer in AI settings first.");
    if (
      !confirm(
        "Send failed checks and the transcript to the AI reviewer? Text masking is partial. Charges may apply. The candidate will be replaced.",
      )
    )
      return "Cancelled";
    render(await explainFailure(selected(), ctx.ai, signal));
    return "Review the generated instructions before testing.";
  });
  bind(".trial", async (signal) => {
    if (!ctx.cfg?.url || ctx.cfg.type !== "chat")
      throw Error("Select a chat completions agent in agent settings first.");
    const scenario = selected().scenario;
    if (
      !confirm(
        "Run the original customer messages twice against " +
          new URL(ctx.cfg.url).host +
          "? Up to " +
          2 * scenario.turns.length +
          " chat requests" +
          (scenario.reference ? " and two reviewer calls" : "") +
          ". Charges and real actions are possible.",
      )
    )
      return "Cancelled";
    changes();
    runs = await trial(
      scenario,
      before.value,
      after.value,
      ctx.cfg,
      ctx.ai,
      signal,
    );
    const box = q(".comparison");
    box.hidden = false;
    box.textContent = runs
      .map((r) => {
        const test = r.results[0];
        return [
          r.name +
            " · " +
            test.status +
            " · peak " +
            Math.max(...test.times) +
            " ms",
          maskText(test.messages.at(-1).content),
          ...evidenceFor(test),
        ].join("\n");
      })
      .join("\n\n");
    q(".save").disabled = false;
    q(".apply").disabled =
      runs[1].results[0].status !== "Passed" || !ctx.applyPrompt;
    return "Trial complete. The connected agent configuration is unchanged.";
  });
  bind(".apply", () => {
    if (!runs || runs[1].results[0].status !== "Passed")
      throw Error("Test the candidate first.");
    if (
      !confirm(
        "Send this system prompt on subsequent chat tests to " +
          new URL(ctx.cfg.url).host +
          " until reload or saving Agent settings?",
      )
    )
      return "Cancelled";
    ctx.applyPrompt(after.value);
    q(".apply").disabled = true;
    return "Session prompt applied. Reload or save Agent settings to clear it.";
  });
  bind(".save", () => {
    for (const run of runs) ctx.addRun(run);
    d.close();
  });
}
