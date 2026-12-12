import test from "node:test";
import assert from "node:assert/strict";
import { diagnose, explainFailure, promptDiff, trial } from "./autofix.mjs";
import {
  extractScenario,
  parseTranscript,
  toScenario,
  maskText,
} from "./replay.mjs";
import { validate } from "../engine.mjs";

const s = {
  name: "Refund",
  language: "English",
  turns: ["Refund?"],
  include: ["sorry"],
  exclude: ["guaranteed"],
  limit: 5000,
};
const failure = {
  scenario: s,
  status: "Failed",
  messages: [{ role: "user", content: "Refund? example@example.com" }],
  checks: [{ ok: false, label: "avoid guaranteed", failureType: "exclude" }],
};
const cfg = {
  url: "https://fixture.example/chat",
  type: "chat",
  model: "fixture",
};
const json = (content) =>
  Response.json({ choices: [{ message: { content } }] });

test("mask contact details and retain only customer turns", () => {
  const messages = parseTranscript(
    "Customer: My name is Mr Doe. +91 98765 43210\nAgent: Thanks!\nUser: example@example.com\nBot: There.",
  );
  assert.doesNotMatch(JSON.stringify(messages), /Doe|98765|example@/);
  assert.equal(maskText("Bearer abcdefghij"), "[TOKEN]");
  const test = toScenario(messages);
  assert.equal(test.turns.length, 2);
  assert.equal(test.assertions[0].value, "There.");
  assert.deepEqual(validate([test]), [test]);
  assert.equal(parseTranscript(JSON.stringify({ messages })).length, 4);
  assert.throws(() => parseTranscript([{ role: "system", content: "rule" }]));
  assert.throws(() => parseTranscript("agent: hi"));
});
test("optional model receives masked fields and cannot inject settings", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.doesNotMatch(init.body, /example@example|secret-prompt/);
    return json(
      JSON.stringify({
        name: "Account",
        language: "English",
        include: ["account"],
        exclude: [],
        audio: "ignored",
        reference: "ignored",
        cause: "Unverified claim",
        patch: "Confirm policy.",
      }),
    );
  });
  const draft = await extractScenario("Caller: Hello example@example.com", cfg);
  assert.equal(draft.reference, undefined);
  assert.equal(draft.audio, undefined);
  const verdict = await explainFailure(
    { ...failure, systemPrompt: "secret-prompt" },
    cfg,
  );
  assert.equal(verdict.patch, "Confirm policy.");
  assert.equal(mock.mock.callCount(), 2);
});
test("local diagnosis leaves checks intact and prompt diffs isolate changed lines", () => {
  const snapshot = structuredClone(failure);
  assert.match(diagnose(failure).patch, /guaranteed/);
  assert.deepEqual(failure, snapshot);
  assert.equal(
    promptDiff("one\ntwo\nthree", "one\nnew\nthree"),
    "  one\n- two\n+ new\n  three",
  );
  assert.equal(
    diagnose({
      ...failure,
      checks: [{ ok: false, label: "latency", failureType: "latency" }],
    }).patch,
    "",
  );
});
test("prompt A/B uses fresh conversations and distinct system roles", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const input = JSON.parse(init.body);
    sent.push(input.messages);
    return json(
      input.messages[0].content === "changed" ? "sorry" : "guaranteed",
    );
  });
  const runs = await trial(s, "previous", "changed", cfg);
  assert.deepEqual(
    sent.map((list) => list[0]),
    [
      { role: "system", content: "previous" },
      { role: "system", content: "changed" },
    ],
  );
  assert.deepEqual(
    runs.map((r) => r.results[0].status),
    ["Failed", "Passed"],
  );
  assert.doesNotMatch(JSON.stringify(runs), /previous|changed/);
  await assert.rejects(
    trial(s, "previous", "changed", cfg, null, AbortSignal.abort()),
    { name: "AbortError" },
  );
  await assert.rejects(trial(s, "a", "a", cfg), /Change/);
  await assert.rejects(trial(s, "a", "b", { ...cfg, type: "webhook" }), /chat/);
  assert.equal(sent.length, 2);
});
