import test from "node:test";
import assert from "node:assert/strict";
import { generate, aggregate } from "./population.mjs";
import { packs } from "./packs.mjs";
import { validate, evaluate } from "../engine.mjs";
test("Eight industry packs have 24 distinct executable examples", async () => {
  assert.equal(Object.keys(packs).length, 8);
  const all = validate(Object.values(packs).flat());
  assert.equal(all.length, 24);
  for (const s of all) assert.notEqual((await evaluate(s)).status, "Error");
});
test("Cohorts use distinct profiles and reproducible sampling", () => {
  const cohort = generate(500, 1);
  assert.deepEqual(cohort, generate(500, 1));
  assert.notDeepEqual(cohort, generate(500, 2));
  assert.equal(new Set(cohort.map((p) => JSON.stringify(p.profile))).size, 500);
  for (const p of cohort) validate([p.scenario]);
  assert.throws(() => generate(501));
  assert.throws(() => generate(100, -1));
});
test("Group statistics include failed turns and request errors", () => {
  const rows = ["Failed", "Passed", "Error"].map((status, i) => ({
    profile: { language: "Hindi" },
    result: { status, times: [[155], [12, 14], []][i] },
  }));
  assert.deepEqual(aggregate(rows, "language"), [
    { group: "Hindi", total: 3, passed: 1, errors: 1, p95: 155 },
  ]);
});
