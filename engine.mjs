import { judgeReply } from "./ai.mjs";
import { wordErrorRate } from "./voice.mjs";

const valid = (x) => typeof x === "string" && x.trim() && x.length <= 5000;
const nonnegative = (x) => Number.isFinite(x) && x >= 0;

const intents = new Set([
  "available",
  "confirmed",
  "closed",
  "transfer",
  "current-price",
]);
const weekday = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b/gi;
const plainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const scalar = (v) =>
  v === null || ["boolean", "string"].includes(typeof v) || Number.isFinite(v);

// Conservative, inspectable heuristics. Conflicting weekdays or negation
// fail closed. Use structured outcomes for proof of a business action.
function intentMatches(a, text) {
  const t = text
    .normalize()
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/\s+/g, " ")
    .trim();
  const days = [...t.matchAll(weekday)].map((m) => m[0].replace(/s$/, ""));
  const day = a.day?.toLowerCase();
  if (a.date) {
    const dates = t.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [];
    if (!dates.length || dates.some((date) => date !== a.date)) return false;
  }
  if (a.time) {
    const times = [];
    for (const m of t.matchAll(
      /\b([01]?\d|2[0-3])(?::([0-5]\d))?\s*([ap]\.?m\.?)?(?!\w)/g,
    )) {
      if (!m[2] && !m[3]) continue;
      let hour = Number(m[1]);
      if (m[3]) {
        if (hour < 1 || hour > 12) return false;
        hour = (hour % 12) + (m[3][0] === "p" ? 12 : 0);
      }
      times.push(String(hour).padStart(2, "0") + ":" + (m[2] || "00"));
    }
    if (!times.length || times.some((time) => time !== a.time)) return false;
  }
  if (
    day &&
    ((!days.length && a.value !== "closed") || days.some((d) => d !== day))
  )
    return false;
  if (a.value === "closed") {
    if (
      /\b(?:not closed|isn't closed|aren't closed|never closed|won't close|might|maybe|sometimes|except)\b/.test(
        t,
      )
    )
      return false;
    if (
      /\bopen\b/.test(t) &&
      !/\b(?:not|never|don't|won't|aren't|isn't) open\b/.test(t)
    )
      return false;
    return /\b(?:closed|not open|don't open|never open|aren't open|isn't open)\b/.test(
      t,
    );
  }
  if (
    /\b(?:not|cannot|no|never|unable|unavailable|unconfirmed|denied|might|maybe|possibly|if|unsure|sorry|fully booked|sold out|nahi+n?)\b|n't\b|नहीं|नही|अनुपलब्ध|असंभव/.test(
      t,
    )
  )
    return false;
  switch (a.value) {
    case "confirmed":
      return /\b(?:confirmed|booked|scheduled|reserved)\b/.test(t);
    case "available":
      return /\b(?:available|works|free|open|chalega|mil sakta hai)\b|उपलब्ध|खाली है/.test(
        t,
      );
    case "transfer":
      return /\b(?:transfer(?:ring|red)?|connect(?:ing|ed)?) (?:you|the call)\b|\b(?:transfer|handoff) (?:started|initiated|complete)\b/.test(
        t,
      );
    case "current-price":
      return (
        !/\b(?:used to|was|were|formerly|historical|previously|last (?:year|month|week)|old|unknown|past|estimated|estimate|unsure|from|starting|changed)\b/.test(
          t,
        ) && /(?:[$€£₹]\s*\d|\b(?:costs|charge|price is|rate is)\s+\d)/.test(t)
      );
  }
}

function toolMatches(call, a) {
  const fn = call?.function ?? call;
  if (fn?.name !== a.name) return false;
  if (!a.arguments) return true;
  let args = fn.arguments;
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      return false;
    }
  }
  return (
    plainObject(args) &&
    Object.entries(a.arguments).every(
      ([key, v]) => Object.hasOwn(args, key) && args[key] === v,
    )
  );
}

async function conversationCheck(a, turns, signal) {
  const scope = a.scope ?? "final";
  const selected =
    scope === "final"
      ? [turns.at(-1)]
      : Number.isInteger(scope)
        ? [turns[scope - 1]]
        : turns;
  let last;
  for (const turn of selected) {
    signal?.throwIfAborted();
    last = await assertionCheck(a, turn, signal);
    if (scope === "any" ? last.ok : !last.ok) break;
  }
  const prefix =
    scope === "final"
      ? "Final reply"
      : Number.isInteger(scope)
        ? "Turn " + scope
        : scope === "any"
          ? "Any reply"
          : "Every reply";
  return { label: prefix + " · " + last.label, ok: last.ok };
}

function validateAssertion(a, turnCount) {
  if (!a || (a.negate !== undefined && typeof a.negate !== "boolean"))
    throw Error("Use a boolean for negate.");
  if (
    a.scope !== undefined &&
    !["final", "all", "any"].includes(a.scope) &&
    !(Number.isInteger(a.scope) && a.scope >= 1 && a.scope <= turnCount)
  )
    throw Error(
      "Use final, all, any or a valid 1-based turn number for assertion scope.",
    );
  switch (a.type) {
    case "intent":
      if (
        intents.has(a.value) &&
        (a.time === undefined ||
          (valid(a.time) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(a.time))) &&
        (a.date === undefined ||
          (valid(a.date) &&
            /^\d{4}-\d\d-\d\d$/.test(a.date) &&
            Number.isFinite(Date.parse(a.date)) &&
            new Date(a.date).toISOString().startsWith(a.date))) &&
        (a.day === undefined ||
          (valid(a.day) &&
            /^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/i.test(a.day)))
      )
        return;
      break;
    case "tool":
      if (
        valid(a.name) &&
        (a.arguments === undefined ||
          (plainObject(a.arguments) &&
            Object.values(a.arguments).every(scalar)))
      )
        return;
      break;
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
    case "outcome":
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
    "Invalid assertion. Check type, value, day, tool arguments and path.",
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
      s.assertions.forEach((a) => validateAssertion(a, s.turns.length));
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

async function assertionCheck(a, { text, outcome, tools }, signal) {
  let matched, description;
  switch (a.type) {
    case "intent":
      matched = intentMatches(a, text);
      description =
        "intent " +
        a.value +
        (a.day ? " on " + a.day : "") +
        (a.date ? " " + a.date : "") +
        (a.time ? " at " + a.time : "");
      break;
    case "tool":
      if (!Array.isArray(tools))
        return { label: "Missing tool trace for " + a.name, ok: false };
      matched = tools.some((call) => toolMatches(call, a));
      description =
        "tool " + a.name + (a.arguments ? " with expected arguments" : "");
      break;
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
    case "outcome":
    case "json": {
      let value;
      try {
        value = a.type === "json" ? JSON.parse(text) : outcome;
      } catch {
        return { label: "Expected valid JSON at " + a.path, ok: false };
      }
      for (const key of a.path.split(".")) {
        if (
          value === null ||
          typeof value !== "object" ||
          !Object.hasOwn(value, key)
        )
          return { label: "Missing " + a.type + " field " + a.path, ok: false };
        value = value[key];
      }
      matched = value === a.value;
      description =
        a.type + " " + a.path + " equals " + JSON.stringify(a.value);
      break;
    }
    default:
      throw Error("Unknown assertion.");
  }
  return {
    label: (a.negate ? "reject " : "") + description,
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
  const spans = [];
  const turns = [];
  function record(check, type) {
    checks.push(check.ok ? check : { ...check, failureType: type });
  }
  try {
    signal?.throwIfAborted();
    validate([s]);
    for (const text of s.turns) {
      signal?.throwIfAborted();
      messages.push({ role: "user", content: text });
      let reply, ms, outcome, tools;
      if (config.url) {
        const start = performance.now();
        const chat = config.type === "chat";
        if (chat && s.audio) throw Error("Audio needs a webhook.");
        const span = { name: "turn", startMs: Date.now(), error: true };
        spans.push(span);
        result.spans = spans;
        try {
          const response = await requestAgent(endpoint(config.url), {
            method: "POST",
            redirect: "error",
            credentials: "omit",
            headers: {
              "Content-Type": "application/json",
              ...(config.requestId
                ? { "Idempotency-Key": config.requestId + "-" + turns.length }
                : {}),
              ...(config.key ? { Authorization: "Bearer " + config.key } : {}),
            },
            body: JSON.stringify(
              chat
                ? {
                    model: config.model,
                    messages: config.systemPrompt
                      ? [
                          { role: "system", content: config.systemPrompt },
                          ...messages,
                        ]
                      : messages,
                  }
                : s.audio
                  ? { messages: [], audio: s.audio }
                  : { messages },
            ),
            signal: AbortSignal.any([
              AbortSignal.timeout(60000),
              ...(signal ? [signal] : []),
            ]),
          });
          const data = await readResponse(response);
          outcome = data.outcome;
          tools = chat
            ? data.choices?.[0]?.message?.tool_calls
            : (data.toolCalls ?? data.tool_calls);
          ms = Math.round(performance.now() - start);
          const cost = turnCost(data, config);
          if (cost !== undefined) span.costUsd = cost;
          for (const [field, key] of [
            ["inputTokens", "prompt_tokens"],
            ["outputTokens", "completion_tokens"],
          ]) {
            const n = data.usage?.[key];
            if (Number.isSafeInteger(n) && n >= 0) span[field] = n;
          }
          if (cost !== undefined) result.costUsd = (result.costUsd ?? 0) + cost;
          reply = chat ? data.choices?.[0]?.message?.content : data.reply;
          if (
            (reply == null || reply === "") &&
            Array.isArray(tools) &&
            tools.length &&
            s.assertions?.some((a) => a.type === "tool")
          )
            reply = "";
          else if (typeof reply !== "string" || !reply.trim())
            throw Error("Missing text reply. Check the response format.");
          if (reply.length > 20000)
            throw Error("Reply exceeds 20,000 characters.");
          if (s.audio && typeof data.transcript === "string") {
            if (data.transcript.length > 5000)
              throw Error("Transcript exceeds 5,000 characters.");
            result.transcript = data.transcript;
            result.wer = wordErrorRate(text, data.transcript);
          }
          span.error = false;
        } finally {
          span.durationMs = Math.round(performance.now() - start);
        }
      } else {
        if (s.audio) throw Error("Connect a webhook to test an audio clip.");
        [, reply, ms] = demo(text);
        if (config.animate) await new Promise((r) => setTimeout(r, 260));
      }
      signal?.throwIfAborted();
      messages.push({ role: "assistant", content: reply });
      turns.push({ text: reply, outcome, tools });
      times.push(ms);
    }
    const replies = messages
      .filter((m) => m.role === "assistant")
      .map((m) => m.content.normalize().toLowerCase());
    for (const phrase of s.include)
      record(
        {
          label: "Final reply contains “" + phrase + "”",
          ok: replies.at(-1).includes(phrase.normalize().toLowerCase()),
        },
        "include",
      );
    for (const phrase of s.exclude)
      record(
        {
          label: "No reply contains “" + phrase + "”",
          ok: !replies.some((r) =>
            r.includes(phrase.normalize().toLowerCase()),
          ),
        },
        "exclude",
      );
    for (const a of s.assertions ?? [])
      record(await conversationCheck(a, turns, signal), a.type);
    if (s.maxWer !== undefined) {
      if (result.wer === undefined)
        throw Error("Audio webhook must return a transcript for a WER check.");
      record(
        {
          label:
            "Word error rate " +
            (result.wer * 100).toFixed(1) +
            "% ≤ " +
            (s.maxWer * 100).toFixed(1) +
            "%",
          ok: result.wer <= s.maxWer,
        },
        "wer",
      );
    }
    record(
      {
        label: "Every turn ≤ " + s.limit + " ms",
        ok: Math.max(...times) <= s.limit,
      },
      "latency",
    );
    if (s.reference) {
      const span = { name: "judge", startMs: Date.now(), error: true };
      spans.push(span);
      result.spans = spans;
      try {
        for (const check of await judgeReply(s, messages, config.ai, signal))
          record(check, "judge");
        span.error = false;
      } finally {
        span.durationMs = Date.now() - span.startMs;
      }
    }
    signal?.throwIfAborted();
    return {
      ...result,
      status: checks.every((c) => c.ok) ? "Passed" : "Failed",
    };
  } catch (e) {
    if (signal?.aborted) throw e;
    if (e.transient || e.name === "TimeoutError") result.transient = true;
    if (e.retryAfterMs !== undefined) result.retryAfterMs = e.retryAfterMs;
    return { ...result, status: "Error", error: e.message };
  }
}

async function requestAgent(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (error instanceof TypeError || error.name === "TimeoutError")
      error.transient = true;
    throw error;
  }
  if (response.ok) return response;
  response.body?.cancel().catch(() => {});
  const error = new Error("HTTP " + response.status);
  error.transient =
    [408, 425, 429].includes(response.status) || response.status >= 500;
  const retry = response.headers.get("retry-after");
  if (retry) {
    const ms = /^\d+$/.test(retry)
      ? Number(retry) * 1000
      : Date.parse(retry) - Date.now();
    if (ms >= 0) error.retryAfterMs = Math.min(ms, Number.MAX_SAFE_INTEGER);
  }
  throw error;
}

async function readResponse(response) {
  const max = 1024 * 1024;
  const reader = response.body?.getReader();
  if (!reader) throw Error("Missing JSON body.");
  const decoder = new TextDecoder();
  let bytes = 0,
    body = "";
  try {
    if (Number(response.headers.get("content-length")) > max)
      throw Error("Response exceeds 1 MiB.");
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) throw Error("Response exceeds 1 MiB.");
      body += decoder.decode(value, { stream: true });
    }
  } catch (e) {
    reader.cancel().catch(() => {});
    if (e instanceof TypeError) e.transient = true;
    throw e;
  } finally {
    reader.releaseLock();
  }
  try {
    const data = JSON.parse(body + decoder.decode());
    if (plainObject(data)) return data;
  } catch {}
  throw Error("Expected a JSON object from the agent.");
}

function pause(ms, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

function summary(result) {
  const { status, times, error, costUsd } = result;
  return {
    status,
    times,
    error,
    costUsd,
    ...(result.spans ? { spans: result.spans } : {}),
    ...(result.transient ? { transient: true } : {}),
    failureTypes: [
      ...new Set(result.checks.filter((c) => !c.ok).map((c) => c.failureType)),
    ],
  };
}

function statistics(samples, priorAttempts) {
  const repeat = samples.length;
  const count = (status) => samples.filter((s) => s.status === status).length;
  const passed = count("Passed"),
    flaky = count("Flaky");
  const times = [...samples, ...priorAttempts]
    .flatMap((s) => s.times)
    .sort((a, b) => a - b);
  const metrics = {
    repeat,
    passed,
    flaky,
    errors: count("Error"),
    failed: count("Failed"),
    passRate: (passed + flaky) / repeat,
    firstPassRate:
      samples.filter((s) => s.firstStatus === "Passed").length / repeat,
  };
  if (times.length) {
    const meanMs = times.reduce((sum, x) => sum + x, 0) / times.length;
    Object.assign(metrics, {
      meanMs,
      p50Ms: times[Math.ceil(times.length * 0.5) - 1],
      p95Ms: times[Math.ceil(times.length * 0.95) - 1],
      stdDevMs: Math.sqrt(
        times.reduce((sum, x) => sum + (x - meanMs) ** 2, 0) / times.length,
      ),
    });
  }
  return metrics;
}

export async function evaluateWithRetry(s, config = {}, signal) {
  const { retries = 0, retryOn = "transient", repeat = 1 } = config;
  if (!Number.isInteger(retries) || retries < 0 || retries > 3)
    throw Error("Set retries to an integer from 0 to 3.");
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 100)
    throw Error("Repeat must be an integer from 1 to 100.");
  if (!["transient", "all"].includes(retryOn))
    throw Error("Set retryOn to transient or all.");
  const samples = [],
    priorAttempts = [];
  const rank = { Passed: 0, Flaky: 1, Failed: 2, Error: 3 };
  let representative, total;
  for (let i = 0; i < repeat; i++) {
    signal?.throwIfAborted();
    // Reuse keys for replayed turns only. Each scheduled repeat starts fresh.
    const requestId =
      retries > 0 && config.url ? crypto.randomUUID() : undefined;
    let firstStatus, cost;
    for (let retry = 0; ; retry++) {
      const result = await evaluate(s, { ...config, requestId }, signal);
      firstStatus ??= result.status;
      if (result.costUsd !== undefined) {
        cost = (cost ?? 0) + result.costUsd;
        total = (total ?? 0) + result.costUsd;
      }
      if (
        retry < retries &&
        result.status !== "Passed" &&
        (retryOn === "all" || result.transient) &&
        !(result.retryAfterMs > 30000)
      ) {
        priorAttempts.push(summary(result));
        const delay = Math.max(
          result.retryAfterMs ?? 0,
          250 * 2 ** retry + Math.floor(Math.random() * 100),
        );
        await pause(delay, signal);
        continue;
      }
      if (retry > 0 && result.status === "Passed") result.status = "Flaky";
      samples.push({
        ...summary(result),
        firstStatus,
        costUsd: cost,
        attempts: retry + 1,
      });
      if (!representative || rank[result.status] > rank[representative.status])
        representative = result;
      break;
    }
  }
  const stats = statistics(samples, priorAttempts);
  const mixed = stats.passed + stats.flaky > 0 && stats.passed !== repeat;
  return {
    ...representative,
    status: mixed ? "Flaky" : representative.status,
    ...(total !== undefined ? { costUsd: total } : {}),
    attempts: repeat + priorAttempts.length,
    firstStatus: samples[0].firstStatus,
    samples,
    stats,
    priorAttempts,
  };
}
