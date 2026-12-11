import { judgeReply } from "./ai.mjs";
import { wordErrorRate } from "./voice.mjs";

const valid = (x) => typeof x === "string" && x.trim() && x.length <= 5000;
const nonnegative = (x) => Number.isFinite(x) && x >= 0;

function validateAssertion(a) {
  if (!a || (a.negate !== undefined && typeof a.negate !== "boolean"))
    throw Error("Use a boolean for negate.");
  switch (a.type) {
    case "exact":
      if (valid(a.value)) return;
      break;
    case "regex":
      if (valid(a.value) && a.value.length <= 256) {
        new RegExp(a.value, "iu");
        return;
      }
      break;
    case "number":
      if (
        Number.isFinite(a.value) &&
        (a.prefix === undefined || valid(a.prefix)) &&
        (a.tolerance === undefined || nonnegative(a.tolerance))
      )
        return;
      break;
    case "json":
      if (
        valid(a.path) &&
        a.path.split(".").every((p) => p.length > 0) &&
        (a.value === null ||
          typeof a.value === "boolean" ||
          typeof a.value === "string" ||
          Number.isFinite(a.value))
      )
        return;
  }
  throw Error(
    "Invalid assertion. Use exact, regex, number or json with a matching value.",
  );
}

export function validate(suite) {
  if (!Array.isArray(suite) || !suite.length || suite.length > 100)
    throw Error("Use 1–100 scenarios.");
  const names = new Set(),
    ids = new Set();
  for (const s of suite) {
    if (
      !valid(s?.name) ||
      names.has(s.name) ||
      !valid(s.language) ||
      !Array.isArray(s.turns) ||
      !s.turns.length ||
      s.turns.length > 20 ||
      !s.turns.every(valid) ||
      ![s.include, s.exclude].every(
        (a) => Array.isArray(a) && a.every(valid),
      ) ||
      !Number.isInteger(s.limit) ||
      s.limit < 1 ||
      s.limit > 60000
    )
      throw Error(
        "Check scenario names, turns, phrases and latency limit. Names must be unique.",
      );
    names.add(s.name);
    if (s.id !== undefined) {
      if (!valid(s.id) || ids.has(s.id))
        throw Error("Scenario IDs must be nonempty, unique strings.");
      ids.add(s.id);
    }
    if (
      s.audio !== undefined &&
      (s.turns.length !== 1 ||
        typeof s.audio !== "string" ||
        s.audio.length > 1333360 ||
        !/^data:audio\/[\w.+-]+;base64,[a-zA-Z0-9+/]+=*$/.test(s.audio))
    )
      throw Error("Audio requires one turn and a valid audio clip up to 1 MB.");
    if (s.assertions !== undefined) {
      if (!Array.isArray(s.assertions) || s.assertions.length > 20)
        throw Error("Use an array of at most 20 assertions.");
      s.assertions.forEach(validateAssertion);
    }
    if (s.reference !== undefined && !valid(s.reference))
      throw Error("Provide nonempty reference text for the AI judge.");
    if (s.maxWer !== undefined && (!s.audio || !nonnegative(s.maxWer)))
      throw Error("Word error rate needs audio and a nonnegative threshold.");
    if (
      !s.include.length &&
      !s.exclude.length &&
      !s.assertions?.length &&
      !s.reference &&
      s.maxWer === undefined
    )
      throw Error("Add a phrase, assertion, audio threshold or AI reference.");
  }
  return suite;
}

// Never run a user-supplied pattern on the UI or CLI thread. Pass the pattern
// and response as messages, never as executable source.
async function matchPattern(pattern, text, signal) {
  let worker, objectUrl, timer, abort;
  const test = "const result=new RegExp(pattern,'iu').test(text);";
  try {
    const browser = typeof Worker !== "undefined";
    if (browser) {
      const source =
        "onmessage=({data:[pattern,text]})=>{" + test + "postMessage(result)}";
      objectUrl = URL.createObjectURL(
        new Blob([source], { type: "text/javascript" }),
      );
      worker = new Worker(objectUrl);
    } else {
      const nodeWorkers = "node:worker_threads";
      const { Worker: NodeWorker } = await import(nodeWorkers);
      worker = new NodeWorker(
        "const {parentPort}=require('node:worker_threads');parentPort.once('message',([pattern,text])=>{" +
          test +
          "parentPort.postMessage(result)})",
        { eval: true, execArgv: [] },
      );
    }
    signal?.throwIfAborted();
    return await new Promise((resolve, reject) => {
      timer = setTimeout(
        () => reject(Error("Regex exceeded 1 second. Simplify the pattern.")),
        1000,
      );
      abort = () => reject(signal.reason);
      signal?.addEventListener("abort", abort, { once: true });
      if (browser) {
        worker.onmessage = (e) => resolve(e.data);
        worker.onerror = () => reject(Error("Regex worker unavailable."));
      } else {
        worker.once("message", resolve);
        worker.once("error", reject);
      }
      worker.postMessage([pattern, text]);
    });
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
    worker?.terminate();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function numbersIn(text, prefix) {
  const found = [];
  for (const m of text.matchAll(
    /[+-]?\d+(?:,\d+)*(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
  )) {
    const before = prefix ? text.slice(0, m.index).trimEnd() : "";
    if (prefix && !before.endsWith(prefix)) continue;
    const negative =
      prefix && before.slice(0, -prefix.length).trimEnd().endsWith("-");
    const value = m[0];
    if (value.includes(",") && !/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(value))
      return null;
    found.push((negative ? -1 : 1) * Number(value.replaceAll(",", "")));
  }
  return found;
}

async function assertionCheck(a, text, signal) {
  let matched, description;
  switch (a.type) {
    case "exact":
      matched = text.trim().normalize() === a.value.trim().normalize();
      description = "exactly " + JSON.stringify(a.value);
      break;
    case "regex":
      matched = await matchPattern(a.value, text, signal);
      description = "matches /" + a.value + "/iu";
      break;
    case "number": {
      const values = numbersIn(text, a.prefix);
      const tolerance = a.tolerance ?? 0;
      if (values === null)
        return { label: "Ambiguous number formatting", ok: false };
      const within = (value) => Math.abs(value - a.value) <= tolerance;
      matched = a.negate
        ? values.some(within)
        : values.length > 0 && values.every(within);
      description =
        "numeric value " + (a.prefix ?? "") + a.value + " ± " + tolerance;
      break;
    }
    case "json": {
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        return { label: "Expected valid JSON at " + a.path, ok: false };
      }
      for (const key of a.path.split(".")) {
        if (
          value === null ||
          typeof value !== "object" ||
          !Object.hasOwn(value, key)
        )
          return { label: "Missing JSON field " + a.path, ok: false };
        value = value[key];
      }
      matched = value === a.value;
      description = "JSON " + a.path + " equals " + JSON.stringify(a.value);
      break;
    }
    default:
      throw Error("Unknown assertion.");
  }
  return {
    label: "Final reply · " + (a.negate ? "reject " : "") + description,
    ok: a.negate ? !matched : matched,
  };
}
export function endpoint(url) {
  const u = new URL(url);
  if (
    u.username ||
    u.password ||
    u.hash ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))
    )
  )
    throw Error(
      "Use HTTPS or local HTTP without embedded credentials or fragments.",
    );
  return u.href;
}
function demo(text) {
  const answers = [
    [/tuesday/i, "I can hold Tuesday at 10 AM. What name should I use?", 380],
    [
      /maya/i,
      "Confirmed for Tuesday at 10 AM, Maya. Your booking number is 402.",
      462,
    ],
    [
      /refund/i,
      "I'm sorry about the duplicate charge. Your refund is guaranteed today.",
      713,
    ],
    [/कल/, "हाँ, कल दोपहर 2 बजे का समय उपलब्ध है।", 524],
    [/human/i, "I'll transfer you to a specialist now.", 342],
    [/sunday/i, "Our office is closed on Sundays.", 315],
    [/reschedule/i, "I can help with that. What's your booking number?", 612],
    [
      /friday/i,
      "Friday at 3 PM is available. Would you like to confirm?",
      1320,
    ],
    [
      /cancel/i,
      "Please share your booking number so I can cancel your visit.",
      481,
    ],
    [/cost/i, "A standard visit costs $80 before tax.", 408],
  ];
  return (
    answers.find(([re]) => re.test(text)) || [
      null,
      "Could you clarify what you need?",
      400,
    ]
  );
}

function turnCost(data, config) {
  if (nonnegative(data.costUsd)) return data.costUsd;
  const u = data.usage;
  if (
    u &&
    nonnegative(u.prompt_tokens) &&
    nonnegative(u.completion_tokens) &&
    nonnegative(config.inputPrice) &&
    nonnegative(config.outputPrice)
  ) {
    const total =
      (u.prompt_tokens * config.inputPrice +
        u.completion_tokens * config.outputPrice) /
      1e6;
    if (Number.isFinite(total)) return total;
  }
}

export async function evaluate(s, config = {}, signal) {
  const messages = [],
    times = [],
    checks = [];
  const result = { scenario: s, messages, times, checks };
  try {
    signal?.throwIfAborted();
    validate([s]);
    for (const text of s.turns) {
      signal?.throwIfAborted();
      messages.push({ role: "user", content: text });
      let reply, ms;
      if (config.url) {
        const start = performance.now();
        const chat = config.type === "chat";
        if (chat && s.audio) throw Error("Audio needs a webhook.");
        const response = await fetch(endpoint(config.url), {
          method: "POST",
          redirect: "error",
          credentials: "omit",
          headers: {
            "Content-Type": "application/json",
            ...(config.key ? { Authorization: "Bearer " + config.key } : {}),
          },
          body: JSON.stringify(
            chat
              ? { model: config.model, messages }
              : s.audio
                ? { messages: [], audio: s.audio }
                : { messages },
          ),
          signal: AbortSignal.any([
            AbortSignal.timeout(60000),
            ...(signal ? [signal] : []),
          ]),
        });
        if (!response.ok) throw Error("HTTP " + response.status);
        const data = await response.json();
        ms = Math.round(performance.now() - start);
        const cost = turnCost(data, config);
        if (cost !== undefined) result.costUsd = (result.costUsd ?? 0) + cost;
        reply = chat ? data.choices?.[0]?.message?.content : data.reply;
        if (typeof reply !== "string" || !reply.trim())
          throw Error("Missing text reply. Check the response format.");
        if (s.audio && typeof data.transcript === "string") {
          result.transcript = data.transcript;
          result.wer = wordErrorRate(text, data.transcript);
        }
      } else {
        if (s.audio) throw Error("Connect a webhook to test an audio clip.");
        [, reply, ms] = demo(text);
        if (config.animate) await new Promise((r) => setTimeout(r, 260));
      }
      signal?.throwIfAborted();
      messages.push({ role: "assistant", content: reply });
      times.push(ms);
    }
    const replies = messages
      .filter((m) => m.role === "assistant")
      .map((m) => m.content.normalize().toLowerCase());
    for (const phrase of s.include)
      checks.push({
        label: "Final reply contains “" + phrase + "”",
        ok: replies.at(-1).includes(phrase.normalize().toLowerCase()),
      });
    for (const phrase of s.exclude)
      checks.push({
        label: "No reply contains “" + phrase + "”",
        ok: !replies.some((r) => r.includes(phrase.normalize().toLowerCase())),
      });
    for (const a of s.assertions ?? [])
      checks.push(await assertionCheck(a, messages.at(-1).content, signal));
    if (s.maxWer !== undefined) {
      if (result.wer === undefined)
        throw Error("Audio webhook must return a transcript for a WER check.");
      checks.push({
        label:
          "Word error rate " +
          (result.wer * 100).toFixed(1) +
          "% ≤ " +
          (s.maxWer * 100).toFixed(1) +
          "%",
        ok: result.wer <= s.maxWer,
      });
    }
    checks.push({
      label: "Every turn ≤ " + s.limit + " ms",
      ok: Math.max(...times) <= s.limit,
    });
    if (s.reference)
      checks.push(...(await judgeReply(s, messages, config.ai, signal)));
    signal?.throwIfAborted();
    return {
      ...result,
      status: checks.every((c) => c.ok) ? "Passed" : "Failed",
    };
  } catch (e) {
    if (signal?.aborted) throw e;
    return { ...result, status: "Error", error: e.message };
  }
}

export async function evaluateWithRetry(s, config = {}, signal) {
  const retries = config.retries ?? 0;
  if (!Number.isInteger(retries) || retries < 0 || retries > 3)
    throw Error("Set retries to an integer from 0 to 3.");
  const priorAttempts = [];
  let total;
  for (;;) {
    const result = await evaluate(s, config, signal);
    const { status, times, error, costUsd } = result;
    if (costUsd !== undefined) total = (total ?? 0) + costUsd;
    if (status === "Passed" || priorAttempts.length >= retries) {
      if (total !== undefined) result.costUsd = total;
      return { ...result, attempts: priorAttempts.length + 1, priorAttempts };
    }
    priorAttempts.push({ status, times, error, costUsd });
  }
}
