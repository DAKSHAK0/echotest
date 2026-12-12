import { test } from "node:test";
import assert from "node:assert/strict";
import { modelList, rankModels } from "./leaderboard.mjs";
import { forecast, promptHints } from "./cost.mjs";
import { toOTLP, parseOTLP } from "./traces.mjs";
import { evaluateWithRetry } from "../engine.mjs";
import { createServer } from "node:http";
const s = {
  name: "Book",
  turns: ["Ask", "Ask"],
  language: "English",
  limit: 2000,
  include: ["yes"],
  exclude: [],
};
const run = (costUsd, status = "Passed") => ({
  name: "Test",
  schemaVersion: 2,
  date: "2026-01-01",
  results: [{ scenario: s, status, costUsd, times: [20, 30] }],
});
test("leaderboard excludes different inputs, repeat counts, demos and supports changing rank criteria", () => {
  const a = run(0.2),
    b = run(0.1, "Failed"),
    c = run(0.3);
  c.results[0].times = [1];
  const changed = structuredClone(c);
  changed.results[0].scenario.limit = 30;
  const repeated = structuredClone(a);
  repeated.results[0].samples = [a.results[0], a.results[0]];
  const all = [a, b, c, { ...a, demo: true }, changed, repeated];
  assert.equal(rankModels(a, all).excluded.length, 3);
  assert.equal(rankModels(a, all).eligible[0].run, c);
  assert.equal(rankModels(a, all, "cost").eligible[0].run, b);
  assert.equal(rankModels(a, all, "latency").eligible[0].run, c);
  assert.throws(() => modelList("gpt\ngpt"));
  assert.throws(() => modelList("A,2\nB"));
  assert.equal(modelList("A,1,4\nB")[0].outputPrice, 4);
});
test("forecast counts failed spend and refuses missing cost or tokens", () => {
  const a = run(0.25);
  a.results.push({
    ...run(0.5, "Failed").results[0],
    scenario: { ...s, name: "other" },
  });
  const [e] = rankModels(a, [a]).eligible;
  const f = forecast(e, 100);
  assert.equal(f.average, 0.75);
  assert.equal(f.monthly, 37.5);
  assert.equal(f.saved, null);
  assert.equal(promptHints(a).length, 2);
  delete a.results[0].costUsd;
  assert.equal(forecast(rankModels(a, [a]).eligible[0], 100).monthly, null);
});
test("OTLP preserves precise relative timestamps and rejects invalid payloads", () => {
  const a = run(0.25);
  assert.throws(() => toOTLP(a));
  a.results[0].spans = [
    { name: "turn", startMs: 1730000000000, durationMs: 101.5 },
    { name: "judge", startMs: 1730000000102, durationMs: 23 },
  ];
  const data = toOTLP(a);
  assert.doesNotMatch(JSON.stringify(data), /Ask/);
  const [trace] = parseOTLP(data);
  assert.equal(trace.total, 125);
  assert.equal(trace.bottleneck.duration, 101.5);
  assert.equal(trace.spans[1].depth, 1);
  data.resourceSpans[0].scopeSpans[0].spans[1].endTimeUnixNano = "1";
  assert.throws(() => parseOTLP(data));
});
test("real HTTP token usage, retry samples and recorded spans reach all three panels", async (t) => {
  const server = createServer((req, res) => {
    req.resume();
    res.end(
      JSON.stringify({
        reply: "yes",
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const a = run(0);
  a.results = [
    await evaluateWithRetry(s, {
      url: "http://127.0.0.1:" + server.address().port,
      inputPrice: 1,
      outputPrice: 2,
      repeat: 2,
    }),
  ];
  const [entry] = rankModels(a, [a]).eligible;
  const f = forecast(entry, 100, 10);
  assert.equal(f.input, 400);
  assert.equal(f.output, 80);
  assert.equal(f.saved, 2000);
  assert.ok(Math.abs(f.monthly - 0.028) < 1e-9);
  assert.equal(parseOTLP(toOTLP(a))[0].spans.length, 5);
});

test("provider timing attributes survive import and are scoped to the selected span", () => {
  const fixture = run(0);
  fixture.results[0].spans = [
    { name: "speech", startMs: 1777777777000, durationMs: 409 },
  ];
  const payload = toOTLP(fixture);
  const speech = payload.resourceSpans[0].scopeSpans[0].spans[1];
  speech.attributes.push(
    { key: "deepgram.latency_ms", value: { doubleValue: 88 } },
    { key: "secret", value: { stringValue: "omit" } },
  );
  const parsed = parseOTLP(payload);
  assert.equal(parsed[0].bottleneck.attrs["deepgram.latency_ms"], 88);
  assert.equal(parsed[0].bottleneck.attrs.secret, undefined);
});
