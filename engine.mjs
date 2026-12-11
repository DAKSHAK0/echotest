export function validate(suite) {
  if (!Array.isArray(suite) || !suite.length || suite.length > 100)
    throw Error("Use 1–100 scenarios.");
  const names = new Set();
  for (const s of suite) {
    const valid = (x) => typeof x === "string" && x.trim() && x.length <= 5000;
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
      !(s.include.length + s.exclude.length) ||
      !Number.isInteger(s.limit) ||
      s.limit < 1 ||
      s.limit > 60000
    )
      throw Error(
        "Check scenario names, turns, phrases and latency limit. Names must be unique.",
      );
    names.add(s.name);
    if (
      s.audio !== undefined &&
      (s.turns.length !== 1 ||
        typeof s.audio !== "string" ||
        s.audio.length > 1333360 ||
        !/^data:audio\/[\w.+-]+;base64,[a-zA-Z0-9+/]+=*$/.test(s.audio))
    )
      throw Error("Audio requires one turn and a valid audio clip up to 1 MB.");
  }
  return suite;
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
export async function evaluate(s, config = {}, signal) {
  const messages = [],
    times = [],
    checks = [];
  try {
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
              : { messages, audio: s.audio || undefined },
          ),
          signal: AbortSignal.any([
            AbortSignal.timeout(60000),
            ...(signal ? [signal] : []),
          ]),
        });
        if (!response.ok) throw Error("HTTP " + response.status);
        const data = await response.json();
        reply = chat ? data.choices?.[0]?.message?.content : data.reply;
        if (typeof reply !== "string" || !reply.trim())
          throw Error("Missing text reply. Check the response format.");
        ms = Math.round(performance.now() - start);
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
    checks.push({
      label: "Every turn ≤ " + s.limit + " ms",
      ok: Math.max(...times) <= s.limit,
    });
    return {
      scenario: s,
      messages,
      times,
      checks,
      status: checks.every((c) => c.ok) ? "Passed" : "Failed",
    };
  } catch (e) {
    if (signal?.aborted) throw e;
    return {
      scenario: s,
      messages,
      times,
      checks,
      status: "Error",
      error: e.message,
    };
  }
}
