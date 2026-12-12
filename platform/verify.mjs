import { PGlite } from "@electric-sql/pglite";
import { randomBytes } from "node:crypto";
import { init, api, workOne, sweep } from "./service.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("Queue, isolation, replay protection, budget, retention and report encryption", async (t) => {
  const db = new PGlite();
  await init(db);
  const token = () => randomBytes(32).toString("hex");
  const users = ["admin", "runner", "viewer", "admin"].map((role, i) => ({
    role,
    actor: "member" + i,
    tenant: i === 3 ? "other" : "demo",
    token: token(),
  }));
  const secret = token(),
    app = api(db, { secret, users, dailyTurns: 10 });
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  t.after(async () => {
    app.close();
    await db.close();
  });
  const suite = JSON.parse(
    readFileSync(new URL("../suite.json", import.meta.url)),
  );
  const call = (id, path = "", method = "GET", body, key = "sample-00001") =>
    fetch("http://127.0.0.1:" + app.address().port + "/v1/" + path, {
      headers: {
        Authorization: "Bearer " + users[id]?.token,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      method,
      body: JSON.stringify(body),
    });
  const data = { schemaVersion: 2, scenarios: suite };
  assert.equal((await call(-1, "metrics")).status, 401);
  assert.equal((await call(2, "runs", "POST", data)).status, 403);
  const res = await call(1, "runs", "POST", data);
  assert.equal(res.status, 202);
  const job = await res.json(),
    path = "runs/" + job.id;
  assert.equal((await (await call(1, "runs", "POST", data)).json()).id, job.id);
  assert.equal(
    (await call(1, "runs", "POST", { ...data, repeat: 2 })).status,
    409,
  );
  assert.equal(
    (await call(1, "runs", "POST", data, "sample-00002")).status,
    429,
  );
  assert.equal((await call(3, path)).status, 404);
  assert.match(
    await (await fetch("http://127.0.0.1:" + app.address().port + "/")).text(),
    /EchoTest/,
  );
  assert.equal((await call(-1, "runs")).status, 401);
  assert.deepEqual((await (await call(3, "runs")).json()).jobs, []);
  const listing = await (await call(2, "runs")).json();
  assert.equal(listing.role, "viewer");
  assert.equal(listing.jobs[0].actor, "member1");
  assert.equal(listing.jobs[0].id, job.id);
  assert(!("payload" in listing.jobs[0]));
  const opts = { secret, agents: { demo: { demo: true } } };
  assert(await workOne(db, opts));
  assert(!(await workOne(db, opts)));
  const row = await (await call(2, path)).json();
  assert.equal(row.state, "blocked");
  assert.equal(row.report.gate.metrics.passed, 6);
  const saved = (await db.query("select * from echo_jobs")).rows[0];
  assert.equal(saved.payload, null);
  assert(!saved.report.includes("Tuesday"));
  assert.equal((await call(1, path, "DELETE")).status, 403);
  assert.equal((await call(0, path, "DELETE")).status, 200);
  assert.equal((await call(0, path)).status, 404);
  await sweep(db);
});
