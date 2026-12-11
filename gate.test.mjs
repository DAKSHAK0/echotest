import test from "node:test";
import assert from "node:assert/strict";
import { gateRun, validatePolicy, junitXML } from "./gate.mjs";
const run = (...names) => ({
  schemaVersion: 2,
  results: names.map((name) => ({
    scenario: { name, id: name, turns: ["Hi"] },
    status: "Passed",
    times: [100],
  })),
});

test("Gate protects baseline coverage and regressions independently", () => {
  const base = run("A", "B");
  const removed = run("B");
  const edited = run("A", "B", "C");
  edited.results[0].scenario.turns = ["Other"];
  assert.equal(gateRun(run("A", "B", "C"), {}, base).passed, true);
  assert.equal(gateRun(edited, {}, base).passed, false);
  assert.equal(gateRun(removed, { minimum_coverage: 50 }, base).passed, false);
  assert.equal(
    gateRun(
      removed,
      { minimum_coverage: 50, fail_on_removed_tests: false },
      base,
    ).passed,
    true,
  );
  assert.equal(
    gateRun(
      run("C"),
      { minimum_coverage: 0, fail_on_removed_tests: false },
      base,
    ).passed,
    false,
  );
  removed.results[0].status = "Failed";
  const verdict = gateRun(
    removed,
    {
      minimum_pass_rate: 0,
      minimum_coverage: 50,
      fail_on_removed_tests: false,
    },
    base,
  );
  assert.equal(verdict.passed, false);
  assert.equal(verdict.metrics.regressions, 1);
});
test("Gate refuses invalid policy, unsupported versions and missing timings", () => {
  for (const policy of [
    null,
    { minimum_coverage: 101 },
    { maximum_flaky_tests: 0.5 },
    { fail_on_removed_tests: 1 },
    { minimum_pass_rtae: 0 },
  ])
    assert.throws(() => validatePolicy(policy));
  assert.throws(() => gateRun({ ...run("A"), schemaVersion: 3 }));
  const empty = run("A");
  empty.results[0].times = [];
  assert.equal(gateRun(empty).passed, false);
});
test("Gate uses raw samples and never trusts a saved decision", () => {
  const candidate = run("first", "second", "third");
  candidate.gate = { passed: true };
  candidate.results[0].priorAttempts = [{ status: "Failed", times: [3000] }];
  candidate.results[1].status = "Error";
  candidate.results[2].samples = [
    { status: "Passed", times: [100] },
    { status: "Passed", times: [2000] },
  ];
  const verdict = gateRun(candidate);
  assert.equal(verdict.passed, false);
  assert.equal(verdict.metrics.flaky, 1);
  assert.equal(verdict.metrics.errors, 1);
  assert.equal(verdict.metrics.p95Ms, 3000);
  assert.equal(verdict.metrics.passRate, 100 / 3);
});
test("JUnit escapes XML, counts policy failures and omits transcripts", () => {
  const report = run('a&b <hi>"', "failure", "broken");
  report.results[0].messages = [{ content: "private detail" }];
  report.results[1].status = "Failed";
  report.results[2].status = "Error";
  const xml = junitXML(report, gateRun(report));
  assert.match(xml, /tests="4" failures="2" errors="1"/);
  assert.match(xml, /a&amp;b &lt;hi&gt;&quot;/);
  assert.doesNotMatch(xml, /private detail/);
});
