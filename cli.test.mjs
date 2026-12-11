import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { validate } from "./engine.mjs";
const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));

async function workspace(t) {
  const cwd = await mkdtemp(join(tmpdir(), "echo-cli-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return {
    json: async (path) => JSON.parse(await readFile(join(cwd, path), "utf8")),
    save: (path, value) => writeFile(join(cwd, path), JSON.stringify(value)),
    run: (args, code = 0, env = {}) =>
      new Promise((resolve, reject) => {
        execFile(
          process.execPath,
          [cli, ...args],
          { cwd, env: { ...env }, timeout: 15000 },
          (err, stdout, stderr) => {
            if ((err ? err.code : 0) !== code)
              return reject(
                Error(
                  args.join(" ") +
                    " unexpected status " +
                    err?.code +
                    " " +
                    stderr,
                ),
              );
            resolve(stdout);
          },
        );
      }),
  };
}
test("CLI creates a portable suite, preserves v1 calls and reports regressions", async (t) => {
  const { run, json, save } = await workspace(t);
  await run(["init"]);
  await run(["init"], 2);
  const report = JSON.parse(await run(["suite.json", "--demo"], 1));
  assert.equal(report.results.length, 8);
  const baseline = structuredClone(report);
  const changed = baseline.results.find((r) => r.status === "Failed");
  changed.status = "Passed";
  changed.checks.forEach((c) => (c.ok = true));
  await save("base.json", baseline);
  await run(["run", "--demo", "--name", "Candidate", "--out", "run.json"], 1);
  assert.equal((await json("run.json")).name, "Candidate");
  const comparison = JSON.parse(
    await run(["compare", "base.json", "run.json"], 1),
  );
  assert.equal(comparison.regressions, 1);
  assert.equal(
    JSON.parse(await run(["compare", "run.json", "run.json"])).regressions,
    0,
  );
  const html = await run(["report", "run.json", "--baseline", "base.json"]);
  assert.match(html, /<html/i);
  assert.match(html, /Candidate/);
});
test("CLI offers offline templates and requires explicit credentials or demo", async (t) => {
  const { run } = await workspace(t);
  const generated = JSON.parse(
    await run(["generate", "Clinic", "--language", "Hindi", "--count", "2"]),
  );
  assert.equal(validate(generated).length, 2);
  for (const args of [
    ["generate", "Clinic", "--ai"],
    ["run"],
    ["run", "--demo", "--ai"],
    ["run", "--demo", "--retries", "4"],
    ["compare", "one"],
    ["run", "--language", "English"],
  ])
    await run(args, 2);
  for (const name of ["chat", "reference"]) {
    const samples = JSON.parse(
      await readFile(
        new URL("./examples/" + name + ".json", import.meta.url),
        "utf8",
      ),
    );
    validate(samples);
  }
});
test("CLI replays failed chat turns, measures costs, excludes credentials", async (t) => {
  const { run, save } = await workspace(t);
  let calls = 0;
  const server = createServer(async (req, res) => {
    req.resume();
    const content = ++calls === 1 ? "try again" : "done";
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 1000, completion_tokens: 500 },
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  await save("suite.json", [
    {
      name: "Retry",
      language: "English",
      turns: ["Go"],
      include: ["done"],
      exclude: [],
      limit: 10000,
    },
  ]);
  const raw = await run(
    ["run", "--retries", "1", "--input-price", "1", "--output-price", "2"],
    0,
    {
      AGENT_URL: "http://127.0.0.1:" + server.address().port,
      AGENT_MODEL: "example",
      AGENT_KEY: "private-token",
    },
  );
  assert.doesNotMatch(raw, /private-token/);
  const [result] = JSON.parse(raw).results;
  assert.equal(calls, 2);
  assert.equal(result.attempts, 2);
  assert.equal(result.costUsd, 0.004);
});
