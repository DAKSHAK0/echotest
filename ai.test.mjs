import { test } from "node:test";
import assert from "node:assert/strict";
import { generateScenarios, judgeReply, templateLanguages } from "./ai.mjs";
import { evaluate, validate } from "./engine.mjs";

const ai = {
  url: "https://chat.example/v1/chat/completions",
  model: "fixture",
  key: "fake-token",
};
const scenario = { reference: "We are closed on Sunday." };
const messages = [
  { role: "user", content: "Earlier, sensitive detail" },
  { role: "assistant", content: "One moment." },
  { role: "user", content: "Sunday hours?" },
  { role: "assistant", content: "We do not open on Sundays." },
];
const sample = {
  name: "Cost",
  personality: "Curious",
  turns: ["What will this cost?"],
  include: ["tax"],
  exclude: [],
};
function completion(reply) {
  return Response.json({
    choices: [{ message: { content: JSON.stringify(reply) } }],
  });
}
test("all seven local template sets require no network and pass suite validation", async (t) => {
  const networking = t.mock.method(globalThis, "fetch", () => {
    throw Error("Unexpected request");
  });
  assert.equal(templateLanguages.length, 7);
  for (const language of templateLanguages) {
    const templates = await generateScenarios("Bicycle repair", language, 10);
    assert.equal(validate(templates).length, 10);
    assert.equal(new Set(templates.map((s) => s.personality)).size, 10);
    assert.ok(
      templates.every(
        (s) => s.language === language && s.name.includes("Bicycle repair"),
      ),
    );
  }
  assert.equal(networking.mock.callCount(), 0);
});
test("bad requests and cancellations do not reach the network", async (t) => {
  const networking = t.mock.method(globalThis, "fetch", () => {
    throw Error("Unexpected request");
  });
  await assert.rejects(
    generateScenarios("test", "English", 1, ai, AbortSignal.abort()),
    { name: "AbortError" },
  );
  await assert.rejects(
    generateScenarios("test", "English", 11, ai),
    /1 and 10/,
  );
  await assert.rejects(
    generateScenarios("test", "unknown", 2),
    /template language/,
  );
  await assert.rejects(
    generateScenarios("test", "English", 1, {
      ...ai,
      url: "http://example.org",
    }),
    /HTTPS/,
  );
  await assert.rejects(judgeReply(scenario, messages), /Configure/);
  assert.deepEqual(await judgeReply({}, messages, ai), []);
  assert.equal(networking.mock.callCount(), 0);
});
test("generated drafts retain only allowed fields and ignore model-provided settings", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, ai.url);
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer fake-token");
    const body = JSON.parse(init.body);
    assert.equal(body.model, "fixture");
    assert.equal(body.messages[0].role, "system");
    assert.deepEqual(JSON.parse(body.messages[1].content), {
      description: "Clinic",
      language: "English",
      count: 1,
    });
    return completion({
      scenarios: [
        {
          ...sample,
          audio: "skip",
          assertions: [{}],
          reference: "ignore",
          language: "Other",
          limit: -1,
        },
      ],
    });
  });
  assert.deepEqual(await generateScenarios("Clinic", "English", 1, ai), [
    { ...sample, language: "English", limit: 3000 },
  ]);
});
test("reject partial or malformed AI responses", async (t) => {
  const replies = [
    new Response("", { status: 429 }),
    Response.json({ choices: [] }),
    completion({ scenarios: [] }),
    completion({ scenarios: [{ ...sample, turns: [] }] }),
    completion({ scenarios: [{ ...sample, include: [] }] }),
    completion({ scenarios: [sample, sample] }),
  ];
  t.mock.method(globalThis, "fetch", async () => replies.shift());
  await assert.rejects(generateScenarios("Clinic", "English", 1, ai), /429/);
  await assert.rejects(
    generateScenarios("Clinic", "English", 1, ai),
    /JSON object/,
  );
  for (const count of [1, 1, 1, 2])
    await assert.rejects(generateScenarios("Clinic", "English", count, ai));
});
test("judge separates semantics from unsupported factual claims, redacts previous turns and rejects invalid scores", async (t) => {
  const pass = {
    similarity: 0.8,
    unsupported: [],
    reason: "Equivalent wording",
  };
  const replies = [
    pass,
    { ...pass, similarity: 0.79 },
    { ...pass, unsupported: ["Free pickup"] },
    { ...pass, similarity: 2 },
    { ...pass, similarity: "0.8" },
    { ...pass, unsupported: null },
  ];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const prompt = JSON.parse(init.body).messages[1];
    assert.deepEqual(JSON.parse(prompt.content), {
      reference: scenario.reference,
      question: messages.at(-2).content,
      answer: messages.at(-1).content,
    });
    return completion(replies.shift());
  });
  for (const outcomes of [
    [true, true],
    [false, true],
    [true, false],
  ]) {
    const checks = await judgeReply(scenario, messages, ai);
    assert.deepEqual(
      checks.map((c) => c.ok),
      outcomes,
    );
  }
  for (let i = 0; i < 3; i++)
    await assert.rejects(judgeReply(scenario, messages, ai), /similarity/);
});
test("a fabricated promise fails the integrated evaluator even with high similarity", async (t) => {
  const target = "https://shop.example/agent";
  const record = {
    ...scenario,
    name: "Sunday",
    language: "English",
    turns: ["Sunday hours?"],
    include: [],
    exclude: [],
    limit: 5000,
  };
  const calls = t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url === target) {
      assert.equal(init.headers.Authorization, undefined);
      assert.ok(!init.body.includes(record.reference));
      return Response.json({
        reply: "Closed Sundays. Free delivery included!",
      });
    }
    assert.equal(url, ai.url);
    return completion({
      similarity: 0.95,
      unsupported: ["Free delivery"],
      reason: "Hours match.",
    });
  });
  const result = await evaluate(validate([record])[0], { url: target, ai });
  assert.equal(result.status, "Failed");
  assert.equal(calls.mock.callCount(), 2);
  assert.ok(
    result.checks.some((c) => !c.ok && c.label.includes("Free delivery")),
  );
});

import { simulateCustomer } from "./simulator.mjs";
import { benchmark, reviewSheet } from "./benchmark/run.mjs";

const options = {
  goal: "Please book an appointment.",
  personality: "Cautious",
};
test("offline simulator reacts to the previous response and observes turn limits", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected request");
  });
  const sample = await simulateCustomer(options);
  assert.equal(sample.turns, 2);
  assert.equal(sample.messages[2].content, "My name is Maya.");
  assert.match(sample.messages[0].content, /Before I decide/);
  const limited = await simulateCustomer({ ...options, maxTurns: 1 });
  assert.equal(limited.reason, "Turn limit");
  assert.equal(limited.turns, 1);
  assert.equal(fetch.mock.callCount(), 0);
});
test("customer model reads webhook replies, keeps credentials separate and stops", async (t) => {
  const endpoint = { url: "https://shop.example/agent", key: "other-key" };
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    const data = JSON.parse(init.body);
    assert.ok(data.max_tokens > 0 && data.max_tokens <= 256);
    if (url === ai.url) {
      assert.equal(init.headers.Authorization, "Bearer fake-token");
      const prompt = JSON.parse(data.messages[1].content);
      assert.equal(prompt.personality, options.personality);
      if (!prompt.transcript.length)
        return completion({ done: false, message: "Visit please." });
      assert.equal(prompt.transcript[1].content, "Monday is open.");
      return completion({ done: true });
    }
    assert.equal(url, endpoint.url);
    assert.equal(init.headers.Authorization, "Bearer other-key");
    assert.deepEqual(data.messages, [
      { role: "user", content: "Visit please." },
    ]);
    return Response.json({
      reply: "Monday is open.",
      costUsd: 0.003,
      usage: { total_tokens: 10 },
    });
  });
  const result = await simulateCustomer(options, endpoint, ai);
  assert.equal(result.reason, "Customer ended conversation");
  assert.equal(result.turns, 1);
  assert.ok(result.costUsd > 0.003);
  assert.equal(fetch.mock.callCount(), 3);
  assert.doesNotMatch(JSON.stringify(result), /other-key|fake-token/);
});
test("zero request allowance, exhausted token budget, reported overage, cancellation", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      reply: "Your name?",
      costUsd: 0.5,
      usage: { total_tokens: 10 },
    }),
  );
  assert.equal(
    (await simulateCustomer({ ...options, maxCostUsd: 0 }, {}, ai)).reason,
    "Cost limit",
  );
  assert.equal(
    (await simulateCustomer({ ...options, maxTokens: 4 }, {}, ai)).reason,
    "Token limit",
  );
  await assert.rejects(simulateCustomer(options, {}, ai, AbortSignal.abort()), {
    name: "AbortError",
  });
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(
    (await simulateCustomer(options, { url: "https://shop.example" })).reason,
    "Cost limit",
  );
  assert.equal(fetch.mock.callCount(), 1);
  const controller = new AbortController();
  await assert.rejects(
    simulateCustomer(
      options,
      { url: "https://shop.example" },
      undefined,
      controller.signal,
      () => controller.abort(),
    ),
    { name: "AbortError" },
  );
  assert.equal(fetch.mock.callCount(), 1);
});
test("synthetic draft labels do not influence human calibration or holdout", () => {
  const sheet = reviewSheet();
  assert.equal(sheet.length, 28);
  assert.equal(new Set(sheet.map((r) => r.language)).size, 7);
  const scores = sheet
    .slice(0, 4)
    .map(({ id }, i) => ({
      id,
      similarity: [0.7, 0.4, 0.68, 0.2][i],
      grounded: true,
    }));
  const initial = benchmark(scores);
  assert.equal(initial.reviewed, 0);
  assert.equal(initial.calibratedThreshold, null);
  assert.equal(initial.humanHoldout.accuracy, null);
  const labels = sheet
    .slice(0, 4)
    .map((row, i) => ({ ...row, reviewer: "test fixture", pass: i % 2 === 0 }));
  const reviewed = benchmark(scores, labels);
  assert.equal(reviewed.calibratedThreshold, 0.7);
  assert.equal(reviewed.humanHoldout.accuracy, 0.5);
  assert.equal(reviewed.unreviewed, 0);
  labels[2].pass = false;
  assert.equal(benchmark(scores, labels).calibratedThreshold, 0.7);
  labels[0].reference = "changed";
  assert.throws(() => benchmark(scores, labels), /stale/);
});
test("custom similarity threshold affects only semantic scoring", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    completion({ similarity: 0.72, reason: "partial", unsupported: ["free"] }),
  );
  assert.deepEqual(
    (await judgeReply(scenario, messages, { ...ai, threshold: 0.7 })).map(
      (c) => c.ok,
    ),
    [true, false],
  );
  await assert.rejects(
    judgeReply(scenario, messages, { ...ai, threshold: 2 }),
    /threshold/,
  );
});
