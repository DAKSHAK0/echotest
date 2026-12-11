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
              reply: "Confirmed Tuesday",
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
  assert.equal(requests[1][1].messages[1].content, "Confirmed Tuesday");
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
  const result = await evaluateWithRetry(suite[7], { ...mockUrl, retries: 3 });
  assert.equal(result.costUsd, 0.375);
  assert.equal(result.attempts, 3);
  assert.deepEqual(
    result.priorAttempts.map((a) => a.status),
    ["Error", "Failed"],
  );
  assert.equal(result.status, "Passed");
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
