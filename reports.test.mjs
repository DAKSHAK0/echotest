import test from "node:test";
import assert from "node:assert/strict";
import {
  compareRuns,
  reportHTML,
  summarizeRun,
  validateReport,
} from "./reports.mjs";

const result = (name, status = "Passed", fields = {}, measures = {}) => ({
  scenario: { name, turns: ["ask"], include: ["yes"], ...fields },
  status,
  times: [20, 40],
  ...measures,
});
const run = (...results) => ({ name: "Booking", date: "2026-11-15", results });

test("matches IDs first, tracks renames and separates changed tests", () => {
  const old = run(
    result("A", "Passed", { id: "1" }),
    result("B", "Passed"),
    result("C", "Failed"),
    result("D", "Failed"),
    result("E", "Passed", { id: "5" }),
  );
  const next = run(
    result("A", "Passed"),
    result("Renamed", "Error", { id: "1" }),
    result("C"),
    result("B", "Failed", { limit: 500 }),
    result("E", "Passed", { id: "77" }),
  );
  const d = compareRuns(old, next);
  assert.equal(d.regressions, 1);
  assert.equal(d.fixes, 1);
  assert.equal(d.comparable, 2);
  assert.equal(d.added, 2);
  assert.equal(d.removed, 2);
  assert.equal(d.changed, 1);
  assert.equal(d.rows[1].name, "Renamed");
  assert.equal(d.rows[1].peakDeltaMs, 0);
});
test("ignores object order, respects changed inputs and handles legacy IDs", () => {
  const before = run(
    result("A", "Passed", { assertions: [{ type: "json", value: 0 }] }),
  );
  const after = run(
    result("A", "Failed", {
      id: "v2",
      assertions: [{ value: 0, type: "json" }],
    }),
  );
  assert.equal(compareRuns(before, after).regressions, 1);
  after.results[0].scenario.assertions[0].value = 1;
  assert.equal(compareRuns(before, after).changed, 1);
});
test("summarizes retries, known costs and turn latency including zeroes", () => {
  const old = run(result("A", "Error", {}, { times: [] }));
  const next = run(
    result(
      "A",
      "Passed",
      {},
      { times: [100, 0, 30, 10], attempts: 3, costUsd: 0 },
    ),
    result("B", "Error", {}, { times: [] }),
  );
  const { baseline, candidate } = compareRuns(old, next);
  assert.equal(baseline.p95Ms, null);
  assert.equal(baseline.costUsd, null);
  assert.deepEqual(candidate, {
    total: 2,
    passed: 1,
    failed: 0,
    errors: 1,
    passRate: 50,
    turns: 4,
    avgMs: 35,
    p50Ms: 10,
    p95Ms: 100,
    maxMs: 100,
    costUsd: 0,
    priced: 1,
    retries: 2,
    attempts: 4,
    samples: 2,
    flaky: 0,
    firstObserved: 1,
    firstPassed: 0,
    firstPassRate: 0,
    confidence95: [0, 79.35],
    failureTypes: { error: 1 },
  });
});
test("reports never embed audio, secrets or active content", () => {
  const tag = "</title><script>alert(1)</script>";
  const record = run(
    result(
      tag,
      "Failed",
      { audio: "privateClip" },
      {
        error: tag,
        checks: [{ label: tag, ok: false }],
        messages: [{ role: "user", content: tag }],
      },
    ),
  );
  const html = reportHTML({ ...record, name: tag, key: "privateKey" }, record);
  assert.doesNotMatch(html, /<script|privateKey|privateClip/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Run comparison/);
  assert.match(html, /0 regressions/);
  assert.match(reportHTML(record), /Test report/);
});
test("reject malformed reports and duplicate rows", () => {
  for (const input of [
    run(),
    run(result("A"), result("A")),
    run(result("A", "Invalid")),
    run(result("A", "Passed", {}, { times: [NaN] })),
    run(result("A", "Passed", { id: "1" }), result("B", "Failed", { id: "1" })),
  ])
    assert.throws(() => reportHTML(input));
});

test("uses all attempts for costs and latency but counts first outcomes once per repeat", () => {
  const base = run(result("Booking"));
  const scenario = result(
    "Booking",
    "Flaky",
    {},
    {
      attempts: 3,
      times: [25],
      costUsd: 0.6,
      samples: [
        {
          status: "Passed",
          firstStatus: "Passed",
          times: [25],
          costUsd: 0.1,
          attempts: 1,
        },
        {
          status: "Flaky",
          firstStatus: "Failed",
          times: [30],
          costUsd: 0.5,
          attempts: 2,
        },
      ],
      priorAttempts: [
        {
          status: "Failed",
          times: [1200],
          costUsd: 0.2,
          failureTypes: ["latency", "latency", "intent"],
        },
      ],
    },
  );
  const candidate = { ...run(scenario), schemaVersion: 2 };
  const d = compareRuns(base, candidate);
  assert.equal(d.regressions, 1);
  assert.equal(d.rows[0].peakDeltaMs, 1160);
  assert.equal(d.candidate.attempts, 3);
  assert.equal(d.candidate.retries, 1);
  assert.equal(d.candidate.samples, 2);
  assert.equal(d.candidate.flaky, 1);
  assert.equal(d.candidate.p95Ms, 1200);
  assert.equal(d.candidate.costUsd, 0.6);
  assert.equal(d.candidate.passRate, 0);
  assert.equal(d.candidate.firstPassRate, 50);
  assert.deepEqual(d.candidate.confidence95, [9.45, 90.55]);
  assert.deepEqual(d.candidate.failureTypes, { latency: 1, intent: 1 });
  assert.match(reportHTML(candidate, base), /50% first try/);
  assert.deepEqual(summarizeRun(candidate), d.candidate);
});
test("baseline coverage includes removed and changed scenarios but ignores candidate additions", () => {
  const baseline = run(result("one"), result("two"), result("three"));
  const candidate = run(
    result("one"),
    result("two", "Passed", { include: ["revised"] }),
    result("four"),
  );
  assert.equal(compareRuns(baseline, candidate).coverage, 1 / 3);
  assert.equal(compareRuns(baseline, candidate).complete, false);
  assert.match(reportHTML(candidate, baseline), /Incomplete comparison/);
  const larger = run(...baseline.results, result("four"));
  assert.equal(compareRuns(baseline, larger).complete, true);
  assert.equal(compareRuns(baseline, larger).coverage, 1);
});
test("rejects invalid schema and malformed attempts, accepts unversioned runs", () => {
  const legacy = run(result("one"));
  assert.equal(validateReport(legacy), legacy);
  assert.throws(() => validateReport({ ...legacy, schemaVersion: 7 }));
  for (const fields of [
    { samples: [] },
    { samples: [{ times: [1], status: "<script>" }] },
    { priorAttempts: [{ status: "Failed", times: [-1] }] },
    { attempts: 0 },
    { costUsd: -1 },
    { samples: [{ status: "Passed", times: [] }], attempts: 3 },
  ]) {
    assert.throws(() =>
      validateReport(run(result("one", "Passed", {}, fields))),
    );
  }
});
test("escapes human review text in the HTML export", () => {
  const html = reportHTML(run(result("one")), null, [
    { verdict: "Incorrect", note: "<script>foo</script>" },
  ]);
  assert.match(html, /Human review · Incorrect/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});
test("classifies legacy recovered retries as flaky without altering source", () => {
  const candidate = run(
    result(
      "one",
      "Passed",
      {},
      { attempts: 2, priorAttempts: [{ status: "Failed", times: [101] }] },
    ),
  );
  const diff = compareRuns(run(result("one")), candidate);
  assert.equal(diff.regressions, 1);
  assert.equal(diff.rows[0].after, "Flaky");
  assert.equal(diff.candidate.passed, 0);
  assert.equal(diff.candidate.flaky, 1);
  assert.equal(candidate.results[0].status, "Passed");
});
