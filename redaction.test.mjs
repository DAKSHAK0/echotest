import test from "node:test";
import assert from "node:assert/strict";
import { redactReport } from "./redaction.mjs";
import { compareRuns, reportHTML } from "./reports.mjs";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const raw = {
  schemaVersion: 2,
  date: "2026-11-15T12:00:00.000Z",
  name: "Billing",
  key: "sensitive",
  results: [
    {
      status: "Flaky",
      times: [40],
      costUsd: 0.15,
      attempts: 3,
      samples: [
        { status: "Passed", times: [40] },
        { status: "Flaky", firstStatus: "Error", times: [30] },
      ],
      priorAttempts: [
        {
          status: "Error",
          error: "Bearer private! user@domain.test",
          times: [50],
        },
      ],
      scenario: {
        name: "Book",
        id: "book",
        audio: "data:audio/ogg;base64,AAAA",
        turns: ["My phone is +91 98765 43210"],
        include: ["yes"],
        limit: 800,
      },
      transcript: "a.b+tag@example.org called (415) 555-1234",
      messages: [
        { role: "user", content: "SSN 123-45-6789. api_key: privateKey" },
      ],
      checks: [
        { ok: false, label: "Check https://example.test/ab?secret=sensitive" },
      ],
      outcome: { cardNumber: "4242424242424242", email: "anon", name: "plan" },
    },
  ],
};

test("copies a repeated report, removes audio, masks obvious identifiers and keeps metrics", () => {
  const original = structuredClone(raw);
  const clean = redactReport(raw);
  assert.deepEqual(raw, original);
  assert.equal(clean.redacted, true);
  assert.equal(clean.date, raw.date);
  assert.equal(clean.results[0].scenario.audioRemoved, true);
  assert.doesNotMatch(
    JSON.stringify(clean),
    /98765|1234|123-45|@|private|42424242|sensitive|AAAA|anon/,
  );
  const diff = compareRuns(clean, clean);
  assert.equal(diff.candidate.attempts, 3);
  assert.equal(diff.candidate.p95Ms, 50);
  assert.equal(diff.candidate.costUsd, 0.15);
  assert.equal(diff.complete, true);
  assert.equal(compareRuns(raw, clean).complete, false);
  assert.doesNotMatch(reportHTML(clean), /private|98765/);
});
test("keeps masked scenario names unique and discards identifying IDs", () => {
  const run = structuredClone(raw);
  run.results.push(structuredClone(run.results[0]));
  run.results.forEach(({ scenario }, i) => {
    scenario.name = scenario.id = i + "@test.dev";
  });
  const clean = redactReport(run);
  assert.deepEqual(
    clean.results.map((r) => r.scenario.name),
    ["[email]", "[email] (2)"],
  );
  assert.ok(clean.results.every((r) => r.scenario.id === undefined));
});
test("CLI writes a separate report once and refuses to overwrite", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "echo-mask-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, "in.json"),
    output = join(dir, "out.json");
  await writeFile(input, JSON.stringify(raw));
  const args = [
    fileURLToPath(new URL("./redaction.mjs", import.meta.url)),
    input,
    output,
  ];
  const execute = () => promisify(execFile)(process.execPath, args);
  await execute();
  assert.deepEqual(
    JSON.parse(await readFile(output, "utf8")),
    redactReport(raw),
  );
  await assert.rejects(execute(), { code: 2 });
});
