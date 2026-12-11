import test from "node:test";
import assert from "node:assert/strict";
import { compareRuns, reportHTML } from "./reports.mjs";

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
