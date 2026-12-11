import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateRun } from "./team.mjs";
import { teamServer } from "./team-server.mjs";

const suite = [
  {
    name: "Intro",
    id: "intro",
    language: "English",
    turns: ["Hello"],
    limit: 1000,
    include: ["Hello"],
    exclude: [],
  },
];
const row = {
  scenario: suite[0],
  messages: [
    { role: "user", content: "Hello" },
    { role: "assistant", content: "Hello!" },
  ],
  checks: [{ label: "Greeting", ok: true }],
  times: [12],
  status: "Passed",
  attempts: 2,
  costUsd: 0.04,
  priorAttempts: [{ status: "Error", times: [] }],
};
const report = {
  name: "Staging",
  demo: false,
  date: new Date().toISOString(),
  results: [row],
};

test("Team snapshots accept agent data and reject unsafe report fields", () => {
  assert.deepEqual(validateRun({ ...report, key: "hidden" }), report);
  for (const change of [
    { messages: [{ role: '" onload="', content: "bad" }] },
    { times: ["bad"] },
    { status: "<bad>" },
    { scenario: { ...suite[0], audio: "https://example.com" } },
  ]) {
    assert.throws(() =>
      validateRun({ ...report, results: [{ ...row, ...change }] }),
    );
  }
});
test("Team members share data and resolve concurrent edits without lost updates", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "echotest-team-"));
  const members = { Alice: "A".repeat(32), Bob: "B".repeat(32) };
  const start = async () => {
    const server = teamServer({ members, dir });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return server;
  };
  let server = await start();
  const stop = () => new Promise((resolve) => server.close(resolve));
  t.after(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  async function request(
    method = "GET",
    path = "",
    value,
    version,
    user = "Alice",
  ) {
    return fetch(
      "http://127.0.0.1:" + server.address().port + "/api/team" + path,
      {
        method,
        body: value ? JSON.stringify(value) : undefined,
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + members[user],
          ...(version ? { "If-Match": '"' + version + '"' } : {}),
        },
      },
    );
  }
  assert.equal((await request("GET", "", null, null, "Stranger")).status, 401);
  assert.equal(
    (await request("POST", "", { kind: "suite", name: "Bad", data: [] }))
      .status,
    400,
  );
  const post = await request("POST", "", {
    kind: "suite",
    name: "Shared",
    data: suite,
    author: "Bob",
  });
  assert.equal(post.status, 201);
  const path = "/" + (await post.json()).id;
  const view = async () => (await request("GET", path)).json();
  assert.equal((await view()).author, "Alice");
  assert.equal(
    (await request("PATCH", path, { text: "Review" }, 1, "Bob")).status,
    200,
  );
  assert.equal((await view()).notes[0].author, "Bob");
  assert.equal((await request("PUT", path, { data: suite }, 1)).status, 412);
  const updates = await Promise.all(
    ["Alice", "Bob"].map((user) =>
      request("PUT", path, { data: [{ ...suite[0], name: user }] }, 2, user),
    ),
  );
  assert.deepEqual(updates.map((r) => r.status).sort(), [200, 412]);
  const before = await view();
  assert.equal(before.version, 3);
  assert.equal(before.author, before.data[0].name);
  await stop();
  server = await start();
  assert.deepEqual(await view(), before);
  assert.equal((await request("DELETE", path, null, 3, "Bob")).status, 403);
  assert.equal((await request("DELETE", path, null, 3, "Alice")).status, 200);
  const shared = await request("POST", "", {
    kind: "report",
    name: "Demo",
    data: report,
  });
  const reportPath = "/" + (await shared.json()).id;
  assert.equal(
    (await request("PUT", reportPath, { data: report }, 1)).status,
    405,
  );
  assert.deepEqual(
    (await (await request("GET", reportPath)).json()).data,
    report,
  );
});

test("Schema 2 preserves flaky repeats, scopes, assertions and quality thresholds", () => {
  const result = {
    ...row,
    scenario: {
      ...row.scenario,
      assertions: [
        {
          type: "tool",
          scope: "any",
          name: "book",
          arguments: { day: "Monday" },
        },
      ],
    },
    status: "Flaky",
    firstStatus: "Error",
    samples: [
      {
        status: "Flaky",
        firstStatus: "Error",
        times: [12],
        attempts: 2,
        failureTypes: ["transport"],
      },
    ],
    stats: { repeat: 1, flaky: 1, passRate: 0 },
  };
  const run = {
    ...report,
    schemaVersion: 2,
    results: [result],
    gate: {
      passed: false,
      failures: ["Unstable test"],
      metrics: { passed: 0, p95Ms: 12 },
      policy: { maximum_flaky_tests: 0 },
    },
  };
  assert.deepEqual(validateRun(run), run);
  assert.throws(() => validateRun({ ...run, schemaVersion: 4 }));
  assert.throws(() =>
    validateRun({
      ...run,
      results: [{ ...result, samples: [{ status: "Error", times: ["bad"] }] }],
    }),
  );
});

test("Reviewers can comment, viewers cannot write, and even admins cannot read personal items", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "echotest-permissions-"));
  const members = {
    Alice: "A".repeat(32),
    Bob: "B".repeat(32),
    Charlene: "C".repeat(32),
    Dev: "D".repeat(32),
  };
  const roles = { Alice: "editor", Bob: "reviewer", Charlene: "admin" };
  const server = teamServer({ dir, members, roles });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const request = (user, path = "", method = "GET", input) =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/team" + path, {
      method,
      body: JSON.stringify(input),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + members[user],
        "If-Match": '"1"',
      },
    });
  const data = { kind: "suite", data: suite, name: "Test" };
  const privatePath =
    "/" +
    (
      await (
        await request("Alice", "", "POST", { ...data, private: true })
      ).json()
    ).id;
  assert.equal((await request("Charlene", privatePath)).status, 404);
  assert.deepEqual((await (await request("Bob")).json()).items, []);
  const path =
    "/" + (await (await request("Alice", "", "POST", data)).json()).id;
  assert.equal((await request("Bob", path, "PUT", data)).status, 403);
  assert.equal(
    (await request("Dev", path, "PATCH", { text: "Hello" })).status,
    403,
  );
  assert.equal(
    (await request("Bob", path, "PATCH", { text: "Hello" })).status,
    200,
  );
  assert.equal((await request("Dev", path)).status, 200);
});
