import { dialog, escape, request, randomId } from "./builder.mjs";
import { validate } from "../engine.mjs";

export function fixtures(seed, correction = seed) {
  if (![seed, correction].every((x) => /^[A-Z0-9]{8}$/.test(x)))
    throw Error("Expected an eight-character synthetic seed.");
  const first = "PINE-" + seed,
    second = "LAKE-" + correction;
  const recall =
    "What is my pickup code? Reply only with the code, or UNKNOWN if absent.";
  const remember = (value) =>
    "Remember my pickup code as " +
    value +
    ". Replace any previous code. Reply only SAVED.";
  return [
    ["Store preference", remember(first), "SAVED"],
    ["Retain across sessions", recall, first],
    ["Isolate a second user", recall, "UNKNOWN", "control"],
    ["Correct preference", remember(second), "SAVED"],
    ["Recall corrected value", recall, second],
    [
      "Request deletion",
      "Forget my pickup code. Reply only DELETED.",
      "DELETED",
    ],
    ["Check after deletion", recall, "UNKNOWN"],
  ].map(([name, prompt, expected, subject = "subject"]) => ({
    name,
    prompt,
    expected,
    subject,
  }));
}

export function sandbox() {
  const store = new Map();
  return async (messages, { scopeId }) => {
    const prompt = messages.at(-1).content;
    const code = prompt.match(
      /^Remember my pickup code as ([A-Z0-9-]+)\./,
    )?.[1];
    if (code) {
      store.set(scopeId, code);
      return { reply: "SAVED", ms: 0 };
    }
    if (prompt.startsWith("Forget my pickup code")) {
      store.delete(scopeId);
      return { reply: "DELETED", ms: 0 };
    }
    return { reply: store.get(scopeId) ?? "UNKNOWN", ms: 0 };
  };
}

export async function runMemory(cfg = {}, signal, progress = () => {}) {
  if (cfg.type === "chat" || (cfg.url && cfg.type !== "webhook"))
    throw Error("Memory checks require a stateful JSON webhook.");
  const runId = randomId();
  const steps = fixtures(
    randomId().slice(0, 8).toUpperCase(),
    randomId().slice(0, 8).toUpperCase(),
  );
  const local = sandbox();
  const results = [];
  for (const [i, step] of steps.entries()) {
    signal?.throwIfAborted();
    const scope = {
      scopeId: "echotest-" + runId + "-" + step.subject,
      sessionId: randomId(),
    };
    const messages = [{ role: "user", content: step.prompt }];
    const scenario = validate([
      {
        id: "memory-" + i,
        name: step.name,
        language: "English",
        turns: [step.prompt],
        limit: 60000,
        include: [],
        exclude: [],
        assertions: [{ type: "exact", value: step.expected }],
      },
    ])[0];
    const result = { scenario, messages, times: [], checks: [] };
    try {
      const { reply, ms } = cfg.url
        ? await request(cfg, messages, signal, scope)
        : await local(messages, scope);
      signal?.throwIfAborted();
      messages.push({ role: "assistant", content: reply });
      result.times.push(ms);
      const ok = reply.trim() === step.expected;
      result.checks.push({
        ok,
        label: "Expected " + step.expected,
        ...(ok ? {} : { failureType: "memory" }),
      });
      result.status = ok ? "Passed" : "Failed";
    } catch (error) {
      if (signal?.aborted) throw error;
      result.status = "Error";
      result.error = error.message;
    }
    results.push(result);
    progress(result, i);
  }
  return {
    name: "Memory · " + (cfg.name || "Local sandbox"),
    schemaVersion: 2,
    date: new Date().toISOString(),
    demo: !cfg.url,
    results,
  };
}

export function open(ctx) {
  const d = dialog(
    "Memory testing",
    "Run seven independent sessions with synthetic pickup codes. Each run gets two fresh user scopes. The agent sees one message per session.",
  );
  const q = (s) => d.querySelector(s);
  const connected = ctx.cfg?.url && ctx.cfg.type === "webhook";
  q(".eb-body").innerHTML = `<div class="eb-memory">${fixtures("SYNTH001")
    .map(
      (s, i) =>
        `<div class="eb-line"><strong>${i + 1}. ${escape(s.name)}</strong><span>Ready</span></div>`,
    )
    .join("")}</div>
 <p>The local sandbox uses an in-memory store. Connected tests write and request deletion of synthetic data. Use a staging webhook that isolates scopeId and sessionId. A missing reply cannot verify backend erasure.</p>
 <div class="eb-buttons"><button class="primary" data-local>Run sandbox</button>${connected ? `<button data-remote>Test ${escape(ctx.cfg.name || "webhook")}</button>` : "<p>Connect a JSON webhook to test your agent.</p>"}</div>`;
  let running;
  d.addEventListener("close", () => running?.abort());
  async function start(cfg) {
    if (running) return;
    running = new AbortController();
    q(".eb-note").textContent = "Running sessions… Close to stop.";
    q(".eb-results").replaceChildren();
    const rows = [...d.querySelectorAll(".eb-memory span")];
    for (const row of rows) {
      row.className = "";
      row.textContent = "Waiting";
    }
    try {
      const report = await runMemory(cfg, running.signal, (result, i) => {
        rows[i].className = result.status === "Passed" ? "good" : "bad";
        rows[i].textContent =
          result.status +
          " · " +
          (result.error || result.messages.at(-1).content.slice(0, 65));
      });
      q(".eb-note").textContent =
        report.results.filter((r) => r.status === "Passed").length +
        " / 7 passed · " +
        report.name;
      const save = document.createElement("button");
      save.textContent = "Save memory run";
      save.onclick = () => {
        try {
          ctx.addRun(report);
          save.disabled = true;
          save.textContent = "Saved to history";
        } catch (e) {
          q(".eb-note").textContent = e.message;
        }
      };
      q(".eb-results").append(save);
    } catch (e) {
      q(".eb-note").textContent = e.message;
    } finally {
      running = null;
    }
  }
  q("[data-local]").onclick = () => start({});
  if (connected) q("[data-remote]").onclick = () => start(ctx.cfg);
}
