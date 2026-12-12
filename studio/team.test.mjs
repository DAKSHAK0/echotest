import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { applyFrame, alertFor, monitorURL, mood } from "./monitor.mjs";
import { prepareJob, platformReport } from "./workspace.mjs";
import { evaluateWithRetry } from "../engine.mjs";
import { gateRun } from "../gate.mjs";

const suite = JSON.parse(
  readFileSync(new URL("../suite.json", import.meta.url)),
);
const run = {
  schemaVersion: 2,
  name: "Demo",
  demo: true,
  date: new Date().toISOString(),
  results: [await evaluateWithRetry(suite[0])],
};
const { passed, failures, metrics } = gateRun(run);
run.gate = { passed, failures, metrics };

test("Monitor drops unconsented transcripts, stale frames and mismatched takeover acknowledgements", () => {
  const calls = new Map();
  const send = (type, seq, data) =>
    applyFrame(calls, { id: "1", type, seq, ...data });
  assert(!send("start", 0, {}));
  assert(!send("turn", 1, { role: "customer", text: "before consent" }));
  assert.equal(calls.size, 0);
  assert(send("start", 0, { consent: true }));
  assert(send("turn", 1, { role: "customer", text: "I am frustrated." }));
  const c = calls.get("1");
  assert.equal(c.sentiment, "negative");
  assert(!send("turn", 1, { role: "customer", text: "stale" }));
  assert(send("metrics", 2, { latencyMs: 1900, silenceMs: 7000 }));
  assert.match(alertFor(c), /Silence/);
  assert(send("escalate", 3, { reason: "Supervisor requested" }));
  assert.equal(alertFor(c), "Supervisor requested");
  c.request = "expected";
  assert(!send("takeover_result", 4, { requestId: "other", accepted: true }));
  assert.equal(c.human, false);
  assert(send("takeover_result", 5, { requestId: "expected", accepted: true }));
  assert.equal(c.human, true);
  assert.equal(alertFor(c), "");
  assert(send("metrics", 6, { consent: false }));
  assert.equal(calls.size, 0);
  assert.equal(mood("धन्यवाद"), "positive");
});
test("Monitor rejects credentials and non-local plaintext URLs", () => {
  assert.throws(() =>
    monitorURL("wss://example.org/watch?token=unsafe", "localhost"),
  );
  assert.throws(() => monitorURL("ws://localhost/watch", "example.org"));
  assert.equal(
    monitorURL("ws://127.0.0.1/monitor", "localhost"),
    "ws://127.0.0.1/monitor",
  );
});
test("Platform client allows only supported job data and completed reports", () => {
  assert.throws(() => prepareJob(suite, 21));
  assert.throws(() => prepareJob([{ ...suite[0], reference: "secret" }], 1));
  const job = prepareJob([{ ...suite[0], key: "hidden" }], 3);
  assert.equal(job.repeat, 3);
  assert(!JSON.stringify(job).includes("hidden"));
  assert.throws(() => platformReport({ state: "running", report: run }));
  assert.equal(
    platformReport({ state: "passed", report: run }).gate.passed,
    passed,
  );
});

const executablePath =
  process.env.CHROMIUM_PATH ||
  ["/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);
test(
  "Studio monitor and platform controls operate in Chromium",
  { skip: !executablePath, timeout: 30000 },
  async (t) => {
    const { chromium } = await import("playwright-core");
    const { buildSync } = await import("esbuild");
    const bundle = buildSync({
      stdin: {
        contents:
          'import {open as monitor} from "./monitor.mjs";import {open as workspace} from "./workspace.mjs";window.monitor=monitor;window.workspace=workspace;',
        resolveDir: import.meta.dirname,
      },
      bundle: true,
      write: false,
      platform: "browser",
      target: "es2022",
    }).outputFiles[0].text;
    const css = readFileSync(new URL("./team.css", import.meta.url), "utf8");
    const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    let submitted;
    const server = createServer(async (req, res) => {
      const reply = (v) =>
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(v));
      if (req.url === "/")
        return res
          .writeHead(200, { "Content-Type": "text/html" })
          .end(
            "<!doctype html><style>" +
              css +
              '</style><script src="/bundle.js"></script>',
          );
      if (req.url === "/bundle.js")
        return res
          .writeHead(200, { "Content-Type": "text/javascript" })
          .end(bundle);
      if (req.url === "/healthz") return reply({ ok: true });
      if (req.headers.authorization !== "Bearer test-token")
        return res.writeHead(401).end();
      if (req.url === "/v1/runs/" + id)
        return reply({ id, state: "passed", report: run });
      if (req.url === "/v1/audit")
        return reply([
          { actor: "Alice", action: "submit", job: id, created: run.date },
        ]);
      if (req.url === "/v1/metrics")
        return reply({ jobs: [{ state: "passed", count: 1 }] });
      if (req.url === "/v1/runs" && req.method === "POST") {
        let data = "";
        for await (const chunk of req) data += chunk;
        submitted = {
          body: JSON.parse(data),
          key: req.headers["idempotency-key"],
        };
        return reply({ id, state: "queued" });
      }
      if (req.url === "/v1/runs")
        return reply({
          tenant: "Sample",
          role: "admin",
          jobs: [{ id, state: "passed", actor: "Alice", created: run.date }],
        });
      res.writeHead(404).end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.goto("http://127.0.0.1:" + server.address().port);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.evaluate(() => {
      window.monitor({});
    });
    await page.getByText("I am frustrated. I paid twice.").waitFor();
    page.once("dialog", (d) => d.dismiss());
    await click("Request takeover");
    page.on("dialog", (d) => d.accept());
    await click("Request takeover");
    await page
      .getByRole("button", { name: "Human joined", exact: true })
      .waitFor();
    await click("Close");
    // Exercise the browser adapter over Playwright's in-process WS route.
    let requested = false;
    await page.routeWebSocket("ws://127.0.0.1/monitor", (ws) => {
      ws.onMessage((raw) => {
        const event = JSON.parse(raw);
        if (event.type === "subscribe") {
          ws.send(
            JSON.stringify({
              type: "start",
              id: "private",
              seq: 0,
              consent: false,
              label: "Hidden call",
            }),
          );
          ws.send(
            JSON.stringify({
              type: "start",
              id: "visible",
              seq: 0,
              consent: true,
              label: "Visible call",
            }),
          );
          ws.send(
            JSON.stringify({
              type: "turn",
              id: "visible",
              seq: 1,
              role: "customer",
              text: "Connect a human",
            }),
          );
        }
        if (event.type === "takeover") {
          requested = true;
          ws.send(
            JSON.stringify({
              type: "takeover_result",
              id: "visible",
              seq: 2,
              requestId: event.requestId,
              accepted: true,
            }),
          );
        }
      });
    });
    await page.reload();
    await page.evaluate(() => {
      window.monitor({});
    });
    await page.locator("summary").click();
    await page.locator("[name=url]").fill("ws://127.0.0.1/monitor");
    await page.locator("input[type=checkbox]").check();
    await click("Connect stream");
    await page.getByText("Connect a human", { exact: true }).waitFor();
    assert.equal(await page.getByText("Hidden call").count(), 0);
    await click("Request takeover");
    await page
      .getByRole("button", { name: "Human joined", exact: true })
      .waitFor();
    assert.equal(requested, true);
    await click("Close");
    await page.evaluate((suite) => {
      window.workspace({ suite, addRun: (r) => (window.imported = r) });
    }, suite);
    await page.getByLabel("Personal API token").fill("test-token");
    await click("Sign in");
    await click("Queue suite");
    await page.getByText(/Submitted /).waitFor();
    assert.ok(submitted.key);
    assert.equal(submitted.body.scenarios.length, suite.length);
    await click("Audit log");
    await page.getByText("Alice · submit").waitFor();
    await click("Back to queue");
    await click("Import report");
    await page.waitForFunction(() => window.imported?.name === "Demo");
    assert.deepEqual(errors, []);
  },
);
