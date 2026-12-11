import pg from "pg";
import { init, api, workOne, sweep } from "./service.mjs";
import { setTimeout as wait } from "node:timers/promises";
import { createHmac } from "node:crypto";
const env = process.env;
if (!env.DATABASE_URL) throw Error("DATABASE_URL required");
const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
  statement_timeout: 15000,
});
const db = {
  query: (...args) => pool.query(...args),
  exec: (sql) => pool.query(sql),
  async transaction(fn) {
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      const out = await fn(connection);
      await connection.query("COMMIT");
      return out;
    } catch (e) {
      await connection.query("ROLLBACK");
      throw e;
    } finally {
      connection.release();
    }
  },
};
const mode = process.argv[2] || "api";
const secret = env.DATA_KEY;
if (!/^[a-f0-9]{64}$/i.test(secret || ""))
  throw Error("DATA_KEY must be 64 hex characters");
const json = (name) => (env[name] ? JSON.parse(env[name]) : undefined);
if (mode === "migrate") {
  await init(db);
  await pool.end();
} else if (mode === "api") {
  const server = api(db, {
    secret,
    users: json("API_USERS"),
    oidc: json("OIDC"),
    dailyTurns: Number(env.DAILY_TURNS || 1000),
  });
  server.listen(Number(env.PORT || 3220), env.BIND || "127.0.0.1", () =>
    console.log("EchoTest API ready"),
  );
  process.on("SIGTERM", () => server.close(() => pool.end()));
} else if (mode === "worker") {
  const agents = json("AGENTS");
  if (!agents || !Object.keys(agents).length) throw Error("AGENTS required");
  const urls = json("NOTIFICATIONS") || {};
  async function notify(event) {
    if (!Object.hasOwn(urls, event.tenant)) return;
    const { url, key, slack } = urls[event.tenant];
    const body = JSON.stringify(
      slack ? { text: "EchoTest " + event.id + " · " + event.state } : event,
    );
    if (new URL(url).protocol !== "https:") throw Error("HTTPS required");
    const headers = { "Content-Type": "application/json" };
    if (key)
      headers["X-EchoTest-Signature"] = createHmac("sha256", key)
        .update(body)
        .digest("hex");
    const res = await fetch(url, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!res.ok) console.warn("Notification delivery failed");
  }
  let quit = false,
    last = 0;
  process.on("SIGTERM", () => (quit = true));
  while (!quit) {
    try {
      if (Date.now() - last > 60000) {
        await sweep(db);
        last = Date.now();
      }
      if (!(await workOne(db, { secret, agents, notify }))) await wait(1000);
    } catch {
      console.error("Worker operation failed");
      await wait(3000);
    }
  }
  await pool.end();
} else throw Error("Expected api, worker or migrate");
