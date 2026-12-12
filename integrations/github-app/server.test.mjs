import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { githubApp } from "./server.mjs";

test("GitHub webhook verifies trust, posts only summary fields and ignores duplicate delivery", async (t) => {
  const sha = "a".repeat(40),
    repo = "sample/repo",
    secret = "t".repeat(32);
  const event = {
    action: "completed",
    installation: { id: 7 },
    repository: { full_name: repo, default_branch: "main" },
    workflow_run: {
      workflow_id: 8,
      id: 9,
      run_attempt: 1,
      conclusion: "failure",
      status: "completed",
      head_branch: "main",
      head_sha: sha,
      event: "workflow_dispatch",
      updated_at: new Date().toISOString(),
      head_repository: { full_name: repo },
    },
  };
  const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const comments = [];
  let requests = 0,
    current = "b".repeat(40);
  const mock = async (url, opts) => {
    requests++;
    assert.ok(url.startsWith("https://api.github.com/"));
    const result = (obj) => Response.json(obj);
    if (url.includes("access_tokens")) return result({ token: "fake" });
    if (url.includes("/commits/main")) return result({ sha });
    if (url.includes("/jobs?"))
      return result({
        total_count: 1,
        jobs: [
          {
            name: "echotest-v1-21-" + sha + "-block-2-3-0-0-342-vs-3-3-1",
            conclusion: "success",
          },
        ],
      });
    if (url.includes("/pulls/21"))
      return result({
        state: "open",
        head: { sha: current },
        base: { ref: "main" },
        title: "@everyone private text",
      });
    if (opts.method === "POST")
      comments.push({
        ...JSON.parse(opts.body),
        performed_via_github_app: { id: 6 },
      });
    return result(comments);
  };
  const server = githubApp(
    { appId: 6, pem, repo, secret, installationId: 7, workflowId: 8 },
    mock,
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  async function send(key = secret) {
    const body = JSON.stringify(event);
    return (
      await fetch("http://127.0.0.1:" + server.address().port + "/webhook", {
        method: "POST",
        headers: {
          "x-github-event": "workflow_run",
          "x-hub-signature-256":
            "sha256=" + createHmac("sha256", key).update(body).digest("hex"),
        },
        body,
      })
    ).status;
  }
  assert.equal(await send("other"), 401);
  event.workflow_run.event = "pull_request";
  assert.equal(await send(), 204);
  assert.equal(requests, 0);
  event.workflow_run.event = "workflow_dispatch";
  assert.equal(await send(), 204);
  assert.equal(comments.length, 0);
  current = sha;
  assert.equal(await send(), 204);
  assert.equal(await send(), 204);
  assert.equal(comments.length, 1);
  assert.match(comments[0].body, /Blocked/);
  assert.match(comments[0].body, /Baseline passed 3\/3 · 1 regressions/);
  assert.doesNotMatch(comments[0].body, /@|private text/);
});
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("CI summary emits only bounded gate metrics from staging", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "echotest-summary-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "run.json");
  const sha = "f".repeat(40);
  function summarize(demo, compare = false) {
    writeFileSync(
      path,
      JSON.stringify({
        demo,
        schemaVersion: 2,
        results: [
          { scenario: { name: "private" }, status: "Passed", times: [211] },
        ],
      }),
    );
    return spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./summary.mjs", import.meta.url)),
        path,
        "65",
        sha,
        ...(compare ? [path] : []),
      ],
      { encoding: "utf8" },
    );
  }
  assert.equal(
    summarize(false).stdout.trim(),
    "echotest-v1-65-" + sha + "-pass-1-1-0-0-211",
  );
  assert.match(summarize(false, true).stdout, /-vs-1-1-0/);
  assert.notEqual(summarize(true).status, 0);
});
