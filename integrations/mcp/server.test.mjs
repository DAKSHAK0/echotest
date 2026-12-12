import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dispatch } from "./server.mjs";

const call = (name, args, env = {}) =>
  dispatch(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
    env,
  ).then((r) => r.result);
const value = (r) => JSON.parse(r.content[0].text);
test("MCP stdio negotiates versions and suppresses notification replies", () => {
  const input =
    ["initialize", "notifications/initialized", "tools/list"]
      .map((method, index) =>
        JSON.stringify({
          jsonrpc: "2.0",
          method,
          ...(index === 1 ? {} : { id: index }),
          params: { protocolVersion: "2025-06-18" },
        }),
      )
      .join("\n") + "\n";
  const r = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./server.mjs", import.meta.url))],
    { input, encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
  const answers = r.stdout
    .trim()
    .split("\n")
    .map((x) => JSON.parse(x));
  assert.equal(answers.length, 2);
  assert.equal(answers[0].result.protocolVersion, "2025-06-18");
  assert.equal(answers[1].result.tools.length, 4);
});
test("MCP generates, evaluates, compares and recommends locally", async () => {
  const report = value(await call("run_suite", {}));
  assert.equal(report.demo, true);
  assert.equal(
    value(await call("compare_runs", { baseline: report, candidate: report }))
      .regressions,
    0,
  );
  assert.ok(
    value(await call("suggest_prompt_fixes", { run: report })).length >= 2,
  );
  const suite = value(
    await call("generate_scenarios", {
      description: "Clinic",
      language: "Hindi",
      count: 2,
    }),
  );
  assert.equal(suite.scenarios[0].language, "Hindi");
  assert.equal((await call("run_suite", { target: "staging" })).isError, true);
  assert.equal(
    (await call("run_suite", { url: "https://example.org" })).isError,
    true,
  );
});

import { createServer } from "node:http";
test("MCP explicitly enabled staging only sends a trusted suite and returns redacted data", async (t) => {
  let calls = 0;
  const server = createServer((req, res) => {
    calls++;
    req.resume();
    res.end(JSON.stringify({ reply: "secret response" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const env = {
    ECHOTEST_MCP_STAGING: "enabled",
    ECHOTEST_MCP_SUITE: fileURLToPath(
      new URL("../../examples/chat.json", import.meta.url),
    ),
    AGENT_URL: "http://127.0.0.1:" + server.address().port,
  };
  assert.equal(
    (await call("run_suite", { target: "staging", scenarios: [] }, env))
      .isError,
    true,
  );
  assert.equal(calls, 0);
  const result = value(await call("run_suite", { target: "staging" }, env));
  assert.equal(calls, 2);
  assert.equal(result.demo, false);
  assert.doesNotMatch(JSON.stringify(result), /secret response|standard visit/);
});
