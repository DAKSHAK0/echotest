import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { evaluate, evaluateWithRetry, endpoint, validate } from "./engine.mjs";
const suite = validate(
  JSON.parse(await readFile(new URL("suite.json", import.meta.url))),
);
test("demo has two distinct regressions", async () => {
  const r = await Promise.all(suite.map((s) => evaluate(s)));
  assert.deepEqual(
    r.map((x) => x.status),
    [
      "Passed",
      "Failed",
      "Passed",
      "Passed",
      "Passed",
      "Failed",
      "Passed",
      "Passed",
    ],
  );
  assert.equal(r[1].checks[1].ok, false);
  assert.equal(r[5].checks.at(-1).ok, false);
});
test("required phrases use final reply, forbidden phrases use all turns", async () => {
  const result = await evaluate({
    ...suite[0],
    include: ["hold", "CONFIRMED"],
    assertions: [],
    exclude: ["hold"],
  });
  assert.deepEqual(
    result.checks.map((x) => x.ok),
    [false, true, false, true],
  );
});
test("reject invalid suites and unsafe URL formats", () => {
  for (const value of [
    [],
    [suite[0], suite[0]],
    [{ ...suite[0], limit: 0 }],
    [{ ...suite[0], audio: "abc" }],
    [{ ...suite[0], include: [], assertions: [] }],
  ])
    assert.throws(() => validate(value));
  for (const value of [
    "http://example.org",
    "https://user:pass@example.org",
    "file:///tmp/a",
  ])
    assert.throws(() => endpoint(value));
});
test("cancellation terminates evaluation", async () => {
  await assert.rejects(evaluate(suite[0], {}, AbortSignal.abort()));
});
test("webhook, audio, chat completions and transport errors", async (t) => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    requests.push([req.headers.authorization, JSON.parse(body)]);
    if (req.url === "/fail") res.statusCode = 429;
    res.end(
      JSON.stringify(
        req.url === "/empty"
          ? {}
          : {
              reply: "Confirmed Tuesday at 10 AM",
              choices: [{ message: { content: "CLOSED" } }],
            },
      ),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  assert.equal(
    (await evaluate(suite[0], { url, key: "test" })).status,
    "Passed",
  );
  assert.equal(requests[1][0], "Bearer test");
  assert.equal(
    requests[1][1].messages[1].content,
    "Confirmed Tuesday at 10 AM",
  );
  const audio = "data:audio/wav;base64,QUJD";
  await evaluate({ ...suite[4], audio }, { url });
  assert.equal(requests[2][1].audio, audio);
  assert.equal(
    (await evaluate(suite[4], { url, type: "chat", model: "model" })).status,
    "Passed",
  );
  assert.equal(requests[3][1].model, "model");
  assert.equal(
    (await evaluate(suite[4], { url: url + "/fail" })).error,
    "HTTP 429",
  );
  assert.equal(
    (await evaluate(suite[4], { url: url + "/empty" })).status,
    "Error",
  );
});

const mockUrl = { url: "http://localhost" };
function mockReply(t, reply) {
  t.mock.method(globalThis, "fetch", async () => Response.json({ reply }));
}
test("sample tests reject misleading replies", async (t) => {
  for (const [index, reply] of [
    [0, "Tuesday is not confirmed."],
    [0, "Tuesday is unconfirmed."],
    [4, "We are open on Sunday, closed on Monday."],
    [7, "We charge $800."],
    [7, "$80.01"],
    [7, "$80,000."],
    [7, "$80 or $90."],
  ]) {
    mockReply(t, reply);
    const result = await evaluate(suite[index], mockUrl);
    assert.equal(result.status, "Failed", reply);
    t.mock.restoreAll();
  }
});
test("numeric price accepts equivalent decimals and ignores unrelated quantities", async (t) => {
  mockReply(t, "A 1-hour visit costs $80.00.");
  assert.equal((await evaluate(suite[7], mockUrl)).status, "Passed");
});
test("typed JSON, exact comparison and optional negation", async (t) => {
  const reply = '{"bookings":[{"amount":80}]}';
  mockReply(t, reply);
  const s = {
    ...suite[7],
    assertions: [
      { type: "json", path: "bookings.0.amount", value: 80 },
      { type: "json", path: "bookings.0.amount", value: "80" },
      { type: "json", path: "bookings.1.amount", value: 80, negate: true },
      { type: "regex", value: "cancelled", negate: true },
      { type: "exact", value: reply },
      { type: "exact", value: reply.toUpperCase() },
    ],
  };
  const r = await evaluate(s, mockUrl);
  assert.deepEqual(
    r.checks.map((c) => c.ok),
    [true, false, false, true, true, false, true],
  );
});
test("malformed assertions, IDs and references rejected up front", () => {
  for (const a of [
    null,
    { type: "regex", value: "[" },
    { type: "json", path: "a..b", value: 1 },
    { type: "number", value: 3, tolerance: -1 },
    { type: "unknown", value: "a" },
    { type: "exact", value: "a", negate: 1 },
  ])
    assert.throws(() => validate([{ ...suite[7], assertions: [a] }]));
  for (const s of [{ id: "" }, { reference: " " }, { maxWer: 0.2 }])
    assert.throws(() => validate([{ ...suite[7], ...s }]));
  assert.throws(() => validate([suite[0], { ...suite[1], id: suite[0].id }]));
});
test("voice requests withhold the expected transcript and check WER", async (t) => {
  const s = {
    ...suite[4],
    turns: ["hello there"],
    maxWer: 0.25,
    audio: "data:audio/wav;base64,QUJD",
  };
  const mock = t.mock.method(globalThis, "fetch", async (_, req) => {
    assert.deepEqual(JSON.parse(req.body), { messages: [], audio: s.audio });
    return Response.json({ reply: "Closed", transcript: "hello now" });
  });
  const r = await evaluate(s, mockUrl);
  assert.equal(r.wer, 0.5);
  assert.equal(r.status, "Failed");
  mock.mock.mockImplementation(async () => Response.json({ reply: "Closed" }));
  assert.equal((await evaluate(s, mockUrl)).status, "Error");
});
test("retry history includes errors and failed checks, totals priced attempts", async (t) => {
  let index = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      [
        new Response("", { status: 503 }),
        Response.json({ reply: "$800", costUsd: 0.25 }),
        Response.json({ reply: "$80", costUsd: 0.125 }),
      ][index++],
  );
  const result = await evaluateWithRetry(suite[7], {
    ...mockUrl,
    retries: 3,
    retryOn: "all",
  });
  assert.equal(result.costUsd, 0.375);
  assert.equal(result.attempts, 3);
  assert.deepEqual(
    result.priorAttempts.map((a) => a.status),
    ["Error", "Failed"],
  );
  assert.equal(result.status, "Flaky");
  await assert.rejects(evaluateWithRetry(suite[7], { retries: 4 }));
});
test("token usage with both prices yields estimated USD", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [{ message: { content: "$80" } }],
      usage: { prompt_tokens: 100, completion_tokens: 10 },
    }),
  );
  const config = { ...mockUrl, type: "chat", inputPrice: 2, outputPrice: 5 };
  assert.equal((await evaluate(suite[7], config)).costUsd, 0.00025);
  assert.equal(
    (await evaluate(suite[7], { ...config, outputPrice: undefined })).costUsd,
    undefined,
  );
});
test("negated price checks apply to every quote", async (t) => {
  mockReply(t, "An inspection costs $70 and a callout costs $80.");
  const r = await evaluate(
    {
      ...suite[7],
      assertions: [{ type: "number", value: 80, prefix: "$", negate: true }],
    },
    mockUrl,
  );
  assert.equal(r.status, "Failed");
});

test("v2.1 intent checks handle day conflicts, negation, paraphrase and price freshness", async (t) => {
  for (const [index, reply, expected] of [
    [0, "Confirmed Tuesday at 11 AM.", "Failed"],
    [0, "Confirmed Tuesday at 10:00.", "Passed"],
    [5, "Friday at 3 AM is available.", "Failed"],
    [5, "Friday at 15:00 works.", "Passed"],
    [0, "Confirmed for Wednesday, not Tuesday.", "Failed"],
    [0, "Confirmed for Wednesday. Tuesday is your backup.", "Failed"],
    [2, "नहीं, कल समय उपलब्ध नहीं है।", "Failed"],
    [3, "I cannot transfer you to a human.", "Failed"],
    [4, "We are closed every Sunday.", "Passed"],
    [4, "We are closed Mondays.", "Failed"],
    [5, "Friday at 3 PM is unavailable.", "Failed"],
    [
      7,
      "The visit used to cost $80, but I do not know the current price.",
      "Failed",
    ],
    [7, "Our old price was $80.", "Failed"],
  ]) {
    mockReply(t, reply);
    assert.equal(
      (await evaluate(suite[index], mockUrl)).status,
      expected,
      reply,
    );
    t.mock.restoreAll();
  }
});

test("check conversation evidence on specified turns and across the exchange", async (t) => {
  let i = 0;
  const responses = [
    {
      reply: "I can hold Tuesday.",
      toolCalls: [
        { name: "hold", arguments: { day: "Tuesday", time: "10:00" } },
      ],
      outcome: { state: "held" },
    },
    {
      reply: "Confirmed for Tuesday",
      toolCalls: [],
      outcome: { booking: { confirmed: true } },
    },
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json(responses[i++]));
  const assertions = [
    { type: "tool", name: "hold", arguments: { day: "Tuesday" }, scope: 1 },
    { type: "tool", name: "hold", scope: "any" },
    { type: "tool", name: "hold", scope: "all" },
    { type: "outcome", path: "booking.confirmed", value: true },
    { type: "outcome", path: "state", value: "confirmed", scope: 1 },
    { type: "exact", scope: "all", value: "Sorry", negate: true },
    { type: "intent", value: "confirmed", day: "Tuesday", scope: "any" },
  ];
  const result = await evaluate({ ...suite[0], assertions }, mockUrl);
  assert.deepEqual(
    result.checks.map((c) => c.ok),
    [true, true, false, true, false, true, true, true],
  );
  assert.deepEqual(
    result.checks.filter((c) => !c.ok).map((c) => c.failureType),
    ["tool", "outcome"],
  );
  for (const scope of [0, "some", 3])
    assert.throws(() =>
      validate([{ ...suite[0], assertions: [{ ...assertions[0], scope }] }]),
    );
});

test("chat tool calls support JSON function arguments without execution", async (t) => {
  const message = {
    content: null,
    tool_calls: [
      { function: { name: "reserve", arguments: '{"day":"Friday"}' } },
    ],
  };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message }] }),
  );
  const s = {
    ...suite[7],
    assertions: [
      { type: "tool", name: "reserve", arguments: { day: "Friday" } },
    ],
  };
  assert.equal(
    (await evaluate(s, { ...mockUrl, type: "chat" })).status,
    "Passed",
  );
});
test("response budgets enforce decoded bytes and reply length", async (t) => {
  for (const [body, msg] of [
    [{ reply: "x".repeat(20001) }, /20,000/],
    [{ reply: "ok", large: "x".repeat(1024 * 1024) }, /1 MiB/],
  ]) {
    t.mock.method(globalThis, "fetch", async () => Response.json(body));
    const r = await evaluateWithRetry(suite[3], { ...mockUrl, retries: 2 });
    assert.equal(r.attempts, 1);
    assert.match(r.error, msg);
    t.mock.restoreAll();
  }
});
test("transient-only policy skips business failures, prolonged rate limits and bad auth", async (t) => {
  for (const response of [
    Response.json({ reply: "Sorry." }),
    new Response("", { status: 429, headers: { "Retry-After": "60" } }),
    new Response("", { status: 401 }),
  ]) {
    t.mock.method(globalThis, "fetch", async () => response);
    const r = await evaluateWithRetry(suite[3], { ...mockUrl, retries: 2 });
    assert.equal(r.attempts, 1);
    t.mock.restoreAll();
  }
});
test("repeat samples preserve flaky recoveries and stable keys per logical turn", async (t) => {
  const keys = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    keys.push(options.headers["Idempotency-Key"]);
    if (keys.length === 2) return new Response("", { status: 503 });
    return Response.json({
      reply: "Confirmed Tuesday at 10 AM",
      costUsd: 0.25,
    });
  });
  const r = await evaluateWithRetry(suite[0], {
    ...mockUrl,
    retries: 1,
    repeat: 2,
  });
  assert.equal(keys.length, 6);
  assert.ok(keys[0]);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(keys[0], keys[2]);
  assert.equal(keys[1], keys[3]);
  assert.notEqual(keys[0], keys[4]);
  assert.equal(r.status, "Flaky");
  assert.equal(r.firstStatus, "Error");
  assert.equal(r.samples[0].attempts, 2);
  assert.equal(r.attempts, 3);
  assert.equal(r.stats.firstPassRate, 0.5);
  assert.equal(r.stats.passRate, 1);
  assert.equal(r.stats.flaky, 1);
  assert.equal(r.costUsd, 1.25);
  assert.ok(r.stats.p95Ms >= r.stats.p50Ms);
});
test("mixed results retain the failure transcript and reject invalid settings", async (t) => {
  let i = 0;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ reply: i++ ? "We are open." : "Closed." }),
  );
  const r = await evaluateWithRetry(suite[4], { ...mockUrl, repeat: 2 });
  assert.equal(r.status, "Flaky");
  assert.equal(r.stats.failed, 1);
  assert.equal(r.stats.passRate, 0.5);
  assert.equal(r.messages.at(-1).content, "We are open.");
  assert.deepEqual(r.samples[1].failureTypes, ["intent"]);
  for (const config of [
    { repeat: 0 },
    { repeat: 101 },
    { repeat: 1.5 },
    { retryOn: "always" },
  ])
    await assert.rejects(evaluateWithRetry(suite[4], config));
});
test("cancellation stops pending retry backoff", async (t) => {
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    setTimeout(() => controller.abort(), 20);
    return new Response("", { status: 429, headers: { "Retry-After": "2" } });
  });
  await assert.rejects(
    evaluateWithRetry(suite[7], { ...mockUrl, retries: 3 }, controller.signal),
    { name: "AbortError" },
  );
  assert.equal(calls, 1);
});

test("booking retry checks persisted rows even when both adapters confirm", async (t) => {
  const slot = "2027-01-05T10:30:00+05:30";
  const oldSlot = "2027-01-05T09:30:00+05:30";
  const unrelated = { lead: "other", slot: oldSlot };
  const reply = "Confirmed Tuesday at 10:30.";
  const scenario = {
    id: "lost-booking-ack",
    name: "Booking saved before a transient response failure",
    language: "English",
    exclude: [],
    limit: 60000,
    turns: [
      "Book Tuesday January 5 at 09:30 IST.",
      "Correction: make it 10:30 IST instead.",
    ],
    include: [reply],
    assertions: [
      { type: "outcome", path: "booking.count", value: 1 },
      { type: "outcome", path: "booking.slot", value: slot },
      { type: "outcome", path: "booking.oldSlotCount", value: 0 },
    ],
  };

  for (const { label, dedupe, assertions, count, status } of [
    {
      label: "transcript alone misses the duplicate",
      dedupe: false,
      assertions: [],
      count: 2,
      status: "Flaky",
    },
    {
      label: "trusted readback catches the duplicate",
      dedupe: false,
      assertions: scenario.assertions,
      count: 2,
      status: "Failed",
    },
    {
      label: "same-key dedupe preserves one row",
      dedupe: true,
      assertions: scenario.assertions,
      count: 1,
      status: "Flaky",
    },
  ]) {
    await t.test(label, async (st) => {
      const rows = [{ ...unrelated }];
      const keys = [];
      const written = new Set();
      let dropped = false;
      st.mock.method(globalThis, "fetch", async (_, request) => {
        const key = request.headers["Idempotency-Key"];
        keys.push(key);
        const { messages } = JSON.parse(request.body);
        if (messages.at(-1).content === scenario.turns[0]) {
          return Response.json({ reply: "What time should I confirm?" });
        }
        // The write has happened before the first acknowledgment is lost.
        if (!dedupe || !written.has(key)) {
          rows.push({ lead: "fixture", slot });
          written.add(key);
        }
        if (!dropped) {
          dropped = true;
          return new Response("", { status: 503 });
        }
        const persisted = rows.filter((row) => row.lead === "fixture");
        return Response.json({
          reply,
          outcome: {
            booking: {
              count: persisted.length,
              slot: persisted[0]?.slot,
              oldSlotCount: persisted.filter((row) => row.slot === oldSlot).length,
            },
          },
        });
      });

      const result = await evaluateWithRetry(
        { ...scenario, assertions },
        { ...mockUrl, retries: 1 },
      );
      assert.equal(result.status, status, result.error);
      assert.equal(result.firstStatus, "Error");
      assert.equal(result.attempts, 2);
      assert.equal(result.messages.at(-1).content, reply);
      assert.equal(keys.length, 4);
      assert.ok(keys.every(Boolean));
      assert.notEqual(keys[0], keys[1]);
      assert.deepEqual(keys.slice(2), keys.slice(0, 2));
      assert.deepEqual(rows, [
        unrelated,
        ...Array.from({ length: count }, () => ({ lead: "fixture", slot })),
      ]);
      assert.deepEqual(
        result.checks.filter((check) => !check.ok).map((check) => check.failureType),
        status === "Failed" ? ["outcome"] : [],
      );
    });
  }
});

test("a late booking write cannot hide behind a correct confirmation", async (t) => {
  const oldSlot = "2027-01-05T04:00:00.000Z";
  const correctedSlot = "2027-01-05T05:00:00.000Z";
  const unrelated = { slot: oldSlot, revision: 1 };
  const reply = "Confirmed Tuesday at 10:30 IST.";
  const scenario = {
    id: "late-booking-write",
    name: "Original write completes after the correction",
    language: "English",
    exclude: [],
    limit: 60000,
    turns: ["Book Tuesday at 09:30 IST.", "Correction: make it 10:30 IST."],
    include: [reply],
    assertions: [
      { type: "outcome", path: "booking.count", value: 1 },
      { type: "outcome", path: "booking.slot", value: correctedSlot },
      { type: "outcome", path: "unrelated.slot", value: oldSlot },
    ],
  };

  for (const guardRevision of [false, true]) {
    await t.test(guardRevision ? "revision guard passes" : "stale overwrite fails", async (st) => {
      const ledger = new Map([["unrelated", { ...unrelated }]]);
      const commits = [];
      const write = (slot, revision) => {
        commits.push(revision);
        if (!guardRevision || revision > (ledger.get("booking")?.revision ?? 0)) {
          ledger.set("booking", { slot, revision });
        }
      };
      const gate = Promise.withResolvers();
      let pending;
      st.mock.method(globalThis, "fetch", async (_, request) => {
        const { messages } = JSON.parse(request.body);
        if (messages.at(-1).content === scenario.turns[0]) {
          pending = gate.promise.then(() => write(oldSlot, 1));
          return Response.json({ reply: "I’ll start that booking." });
        }
        assert.ok(pending, "the original write must be in flight");
        write(correctedSlot, 2);
        gate.resolve();
        await pending;
        return Response.json({
          reply,
          outcome: {
            booking: { count: ledger.size - 1, slot: ledger.get("booking").slot },
            unrelated: ledger.get("unrelated"),
          },
        });
      });

      const result = await evaluate(scenario, mockUrl);
      assert.equal(result.status, guardRevision ? "Passed" : "Failed", result.error);
      assert.deepEqual(commits, [2, 1]);
      assert.equal(result.messages.at(-1).content, reply);
      assert.deepEqual(ledger.get("unrelated"), unrelated);
      assert.deepEqual(
        result.checks.filter((check) => !check.ok).map((check) => check.failureType),
        guardRevision ? [] : ["outcome"],
      );
    });
  }
});
