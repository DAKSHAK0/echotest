import { readFileSync } from "node:fs";
const dashboard = readFileSync(new URL("../index.html", import.meta.url));
import {
  randomUUID,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHash,
} from "node:crypto";
import { createServer } from "node:http";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { evaluateWithRetry, validate, endpoint } from "../engine.mjs";
import { gateRun } from "../gate.mjs";
const hash = (v) => createHash("sha256").update(v).digest("hex");
const max = 4 * 1024 * 1024;
function fail(code, msg) {
  throw Object.assign(new Error(msg), { http: code });
}
function vault(secret) {
  if (!/^[a-f0-9]{64}$/i.test(secret || ""))
    throw Error("Use 32 random bytes in hex for DATA_KEY");
  const key = Buffer.from(secret, "hex");
  return {
    seal(data, aad) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      cipher.setAAD(Buffer.from(aad));
      const body = Buffer.concat([
        cipher.update(JSON.stringify(data), "utf8"),
        cipher.final(),
      ]);
      return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString(
        "base64",
      );
    },
    open(data, aad) {
      const b = Buffer.from(data, "base64"),
        dec = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
      dec.setAuthTag(b.subarray(12, 28));
      dec.setAAD(Buffer.from(aad));
      return JSON.parse(
        Buffer.concat([dec.update(b.subarray(28)), dec.final()]).toString(),
      );
    },
  };
}
export async function init(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS echo_jobs(
 id uuid PRIMARY KEY,tenant text NOT NULL,request_key text NOT NULL,digest text NOT NULL,
 state text NOT NULL DEFAULT 'queued',payload text,report text,
 created timestamptz DEFAULT now(),started timestamptz,finished timestamptz,
 UNIQUE(tenant,request_key));
 CREATE INDEX IF NOT EXISTS echo_queue ON echo_jobs(state,created);
 CREATE TABLE IF NOT EXISTS echo_events(
 tenant text NOT NULL,actor text NOT NULL,action text NOT NULL,job uuid,created timestamptz DEFAULT now());
 CREATE TABLE IF NOT EXISTS echo_budget(tenant text PRIMARY KEY,day date,used integer);`);
}
function audit(db, tenant, actor, action, id) {
  return db.query(
    "insert into echo_events(tenant,actor,action,job) values ($1,$2,$3,$4)",
    [tenant, actor, action, id],
  );
}
async function parse(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    fail(415, "Use application/json");
  const parts = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    if (bytes > max) fail(413, "Limit 4 MiB");
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts));
  } catch {
    fail(400, "Malformed JSON");
  }
}
function resolveIdentity(users, oidc) {
  if (!Array.isArray(users) || !users.length) throw Error("Define API_USERS");
  const keys = new Map(),
    subjects = new Map();
  for (const u of users) {
    if (
      !/^[a-zA-Z0-9_-]{1,60}$/.test(u.tenant || "") ||
      !u.actor ||
      !["viewer", "runner", "admin"].includes(u.role) ||
      (!u.token && !u.subject)
    )
      throw Error("Check user roles and workspace names");
    if (u.token) {
      if (!/^[\w.-]{32,256}$/.test(u.token) || keys.has(hash(u.token)))
        throw Error("Use unique random tokens of at least 32 characters");
      keys.set(hash(u.token), u);
    }
    if (u.subject) {
      if (subjects.has(u.subject)) throw Error("Duplicate subject");
      subjects.set(u.subject, u);
    }
  }
  let jwks;
  if (oidc) {
    if (
      !oidc.audience ||
      !oidc.issuer ||
      new URL(oidc.jwks).protocol !== "https:"
    )
      throw Error("Invalid OIDC config");
    jwks = createRemoteJWKSet(new URL(oidc.jwks));
  }
  return async (auth) => {
    const bearer = /^Bearer ([^\s]+)$/.exec(auth || "")?.[1];
    if (!bearer) return;
    let u = keys.get(hash(bearer));
    if (!u && jwks)
      try {
        const { payload } = await jwtVerify(bearer, jwks, {
          issuer: oidc.issuer,
          audience: oidc.audience,
          algorithms: ["RS256", "ES256"],
          requiredClaims: ["sub", "exp"],
        });
        u = subjects.get(payload.sub);
      } catch {
        return;
      }
    if (u && (!u.expires || Date.parse(u.expires) > Date.now())) return u;
  };
}
export function api(db, { secret, users, oidc, dailyTurns = 1000 }) {
  const auth = resolveIdentity(users, oidc),
    crypt = vault(secret),
    requests = new Map();
  if (!Number.isInteger(dailyTurns) || dailyTurns < 1)
    throw Error("Invalid daily turn cap");
  return createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    async (req, res) => {
      const send = (status, out) => {
        res.writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(JSON.stringify(out));
      };
      try {
        const path = req.url;
        if (path === "/healthz" && req.method === "GET") {
          await db.query("select 1");
          return send(200, { ok: true });
        }
        if (path === "/" && req.method === "GET") {
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
          });
          return res.end(dashboard);
        }
        const user = await auth(req.headers.authorization);
        if (!user) fail(401, "Authentication required");
        const { tenant, actor, role } = user;
        const bucket = (Date.now() / 60000) | 0;
        const count = requests.get(user);
        const record = count?.bucket === bucket ? count : { bucket, n: 0 };
        requests.set(user, record);
        if (++record.n > 120) fail(429, "Slow down");
        if (req.method === "GET" && path === "/v1/runs") {
          const jobs = await db.query(
            "select j.id,j.state,j.created,j.finished,e.actor from echo_jobs j left join echo_events e on j.tenant=e.tenant and j.id=e.job and e.action='submit' where j.tenant=$1 order by j.created desc limit 100",
            [tenant],
          );
          return send(200, { tenant, role, jobs: jobs.rows });
        }
        if (req.method === "GET" && path === "/v1/metrics") {
          const stats = await db.query(
            "select state,count(*)::int as count from echo_jobs where tenant=$1 group by state",
            [tenant],
          );
          return send(200, { jobs: stats.rows });
        }
        if (req.method === "GET" && path === "/v1/audit" && role === "admin") {
          return send(
            200,
            (
              await db.query(
                "select actor,action,job,created from echo_events where tenant=$1 order by created desc limit 100",
                [tenant],
              )
            ).rows,
          );
        }
        if (req.method === "POST" && path === "/v1/runs") {
          if (role === "viewer") fail(403, "Runner role required");
          const input = await parse(req);
          const key = req.headers["idempotency-key"];
          if (!/^[A-Za-z0-9._-]{8,128}$/.test(key || ""))
            fail(400, "Provide Idempotency-Key (8–128 characters)");
          if (input?.schemaVersion !== 2 || !Array.isArray(input.scenarios))
            fail(400, "Expected version 2 suite");
          const repeat = input.repeat ?? 1;
          if (!Number.isInteger(repeat) || repeat < 1 || repeat > 20)
            fail(400, "Choose 1–20 repetitions");
          let scenarios;
          try {
            scenarios = validate(input.scenarios);
          } catch {
            fail(400, "Invalid scenario");
          }
          if (scenarios.some((s) => s.reference || s.audio))
            fail(422, "Use the local runner for recordings and AI judging");
          const turns =
            repeat * scenarios.reduce((n, s) => n + s.turns.length, 0);
          const digest = hash(JSON.stringify({ repeat, scenarios }));
          const id = randomUUID();
          const job = await db.transaction(async (tx) => {
            const inserted = await tx.query(
              "insert into echo_jobs (tenant,id,request_key,digest,payload) values($1,$2,$3,$4,$5) on conflict(tenant,request_key) do nothing returning id,state",
              [
                tenant,
                id,
                key,
                digest,
                crypt.seal({ repeat, scenarios }, tenant + id),
              ],
            );
            if (!inserted.rows.length) {
              const existing = (
                await tx.query(
                  "select id,state,digest from echo_jobs where tenant=$1 and request_key=$2",
                  [tenant, key],
                )
              ).rows[0];
              if (existing?.digest !== digest)
                fail(409, "Key already used with different input");
              return { id: existing.id, state: existing.state };
            }
            const cost = await tx.query(
              "insert into echo_budget values($1,current_date,$2) on conflict(tenant) do update set used=case when echo_budget.day=current_date then echo_budget.used+excluded.used else excluded.used end,day=current_date returning used",
              [tenant, turns],
            );
            if (cost.rows[0].used > dailyTurns)
              fail(429, "Daily turn budget exceeded");
            await audit(tx, tenant, actor, "submit", id);
            return inserted.rows[0];
          });
          return send(202, job);
        }
        const id =
          /^\/v1\/runs\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(
            path,
          )?.[1];
        if (id && req.method === "GET") {
          const row = (
            await db.query(
              "select id,state,created,finished,report from echo_jobs where tenant=$1 and id=$2",
              [tenant, id],
            )
          ).rows[0];
          if (!row) fail(404, "Unknown job");
          if (row.report) {
            row.report = crypt.open(row.report, tenant + id);
            await audit(db, tenant, actor, "read", id);
          }
          return send(200, row);
        }
        if (id && req.method === "DELETE") {
          if (role !== "admin") fail(403, "Admin required");
          await db.transaction(async (tx) => {
            const del = await tx.query(
              "delete from echo_jobs where id=$1 and tenant=$2 and state <> 'running' returning id",
              [id, tenant],
            );
            if (!del.rows.length) fail(404, "Unknown or running job");
            await audit(tx, tenant, actor, "delete", id);
          });
          return send(200, { deleted: true });
        }
        fail(404, "Unknown route");
      } catch (e) {
        send(e.http || 500, { error: e.http ? e.message : "Internal error" });
      }
    },
  );
}
export async function workOne(
  db,
  { secret, agents = {}, notify, deadlineMs = 600000 },
) {
  const crypt = vault(secret);
  const job = (
    await db.query(
      `UPDATE echo_jobs SET state='running',started=now() WHERE id=(SELECT id FROM echo_jobs WHERE state='queued' ORDER BY created FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id,tenant,payload`,
    )
  ).rows[0];
  if (!job) return false;
  const { tenant, id } = job;
  let state = "failed",
    report = null;
  try {
    const { scenarios, repeat } = crypt.open(job.payload, tenant + id);
    const config = Object.hasOwn(agents, tenant) ? agents[tenant] : null;
    if (!config || (!config.demo && !config.url))
      throw Error("Missing tenant configuration");
    if (config.url) endpoint(config.url);
    const signal = AbortSignal.timeout(deadlineMs);
    const results = [];
    for (const s of scenarios) {
      signal.throwIfAborted();
      results.push(
        await evaluateWithRetry(s, { ...config, repeat, retries: 0 }, signal),
      );
    }
    const run = {
      schemaVersion: 2,
      name: config.name || tenant,
      date: new Date().toISOString(),
      demo: !config.url,
      results,
    };
    const { passed, failures, metrics } = gateRun(run);
    const output = JSON.stringify({
      ...run,
      gate: { passed, failures, metrics },
    });
    if (Buffer.byteLength(output) > 16 * 1024 * 1024)
      throw Error("Report too large");
    report = crypt.seal(JSON.parse(output), tenant + id);
    state = passed ? "passed" : "blocked";
  } catch {
    /* Fail closed. Never put provider messages or credentials in logs. */
  }
  const updated = await db.query(
    "update echo_jobs set report=$1,state=$2,payload=null,finished=now() where id=$3 and state='running' returning id",
    [report, state, id],
  );
  if (updated.rows.length) {
    await audit(db, tenant, "worker", state, id);
    if (notify) await notify({ tenant, id, state });
  }
  return true;
}
export async function sweep(db) {
  await db.query(
    "update echo_jobs set state='interrupted',payload=null,finished=now() where state='running' and started<now()-interval '12 minutes'",
  );
  await db.query(
    "delete from echo_jobs where coalesce(finished,created)<now()-interval '7 days'",
  );
  await db.query(
    "delete from echo_events where created<now()-interval '30 days'",
  );
}
