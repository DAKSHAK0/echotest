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
  assert.equal(
    (
      await request(
        "DELETE",
        path,
        null,
        3,
        before.author === "Alice" ? "Bob" : "Alice",
      )
    ).status,
    403,
  );
  assert.equal(
    (await request("DELETE", path, null, 3, before.author)).status,
    200,
  );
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
