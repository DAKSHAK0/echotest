import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { summary, notifyFailure } from "./summary.mjs";

const gate = {
  passed: false,
  failures: ["private detail"],
  metrics: { passed: 1, total: 2, errors: 1, flaky: 0, p95Ms: 1200 },
};
test("CI templates parse and the offline check is repeatable", () => {
  for (const name of ["github.yml", "gitlab.yml"])
    assert.ok(parse(readFileSync(new URL(name, import.meta.url), "utf8")));
  const run = () =>
    execFileSync(
      process.execPath,
      [fileURLToPath(new URL("./check.mjs", import.meta.url))],
      {
        encoding: "utf8",
        env: { PATH: process.env.PATH },
      },
    );
  const first = run();
  assert.match(first, /Offline smoke test · Passed/);
  assert.equal(first, run());
});
test("CI summaries and failure alerts disclose only counts and use a mocked webhook", async () => {
  const requests = [];
  const fake = async (url, options) => {
    requests.push(options);
    return { ok: true };
  };
  assert.doesNotMatch(summary(gate, false), /private detail/);
  await notifyFailure(
    { ...gate, passed: true },
    "https://example.invalid",
    fake,
  );
  await assert.rejects(notifyFailure(gate, "http://example.invalid", fake));
  assert.equal(requests.length, 0);
  await notifyFailure(gate, "https://example.invalid", fake);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].redirect, "error");
  assert.doesNotMatch(requests[0].body, /private detail/);
  assert.match(JSON.parse(requests[0].body).text, /1\/2/);
});
