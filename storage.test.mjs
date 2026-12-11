import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { mergeSuites, mergeHistory } from "./storage.mjs";

test("Independent scenario edits merge and conflicting edits stop", () => {
  const first = { id: "1", name: "one" },
    second = { id: "2", name: "two" };
  const base = [first, second];
  const a = { ...first, name: "rename" },
    b = { ...second, limit: 4 };
  assert.deepEqual(mergeSuites(base, [a, second], [first, b]), [a, b]);
  assert.throws(() => mergeSuites(base, [a, second], [second]), {
    name: "ConflictError",
  });
  assert.throws(
    () => mergeSuites(base, [a, second], [{ ...first, limit: 2 }, second]),
    { name: "ConflictError" },
  );
  assert.throws(
    () => mergeSuites(base, [a, second], [first, { ...b, name: "rename" }]),
    { name: "ConflictError" },
  );
});
test("A stale tab cannot resurrect cleared history or erase unseen runs", () => {
  assert.deepEqual(mergeHistory(["1"], ["2", "1"], ["3"]), ["2", "3"]);
  assert.deepEqual(mergeHistory(["1"], [], ["3", "1"]), ["3"]);
});
const executablePath =
  process.env.CHROME_BIN ||
  ["/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);
test(
  "Two real tabs migrate v1, exchange notifications, merge runs, reject lost edits and recover a backup",
  { skip: !executablePath, timeout: 30000 },
  async (t) => {
    const { chromium } = await import("playwright-core");
    const js = readFileSync(new URL("storage.mjs", import.meta.url));
    const server = createServer((req, res) => {
      if (req.url === "/storage.mjs")
        res.writeHead(200, { "Content-Type": "text/javascript" }).end(js);
      else
        res
          .writeHead(200, { "Content-Type": "text/html" })
          .end("<title>EchoTest storage</title>");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath, headless: true });
    t.after(() => browser.close());
    const context = await browser.newContext();
    const a = await context.newPage(),
      b = await context.newPage();
    const url = "http://127.0.0.1:" + server.address().port;
    await Promise.all([a.goto(url), b.goto(url)]);
    await a.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("echotest", 1);
          req.onupgradeneeded = () => {
            req.result.createObjectStore("local").put(
              {
                suite: [
                  { name: "a", id: "1" },
                  { name: "b", id: "2" },
                ],
                runs: [{ name: "initial" }],
              },
              "workspace",
            );
          };
          req.onsuccess = () => {
            req.result.close();
            resolve();
          };
          req.onerror = () => reject(req.error);
        }),
    );
    for (const p of [a, b])
      await p.evaluate(async () => {
        window.db = await (await import("/storage.mjs")).openStorage();
        window.workspace = await db.read();
        db.subscribe(() => (window.changed = true));
      });
    assert.equal(await a.evaluate(() => workspace.runs[0].name), "initial");
    await a.evaluate(() => {
      workspace.suite[0].name = "A";
      workspace.runs.unshift({ name: "A" });
      return db.write(workspace);
    });
    await b.waitForFunction(() => window.changed);
    const saved = await b.evaluate(() => {
      workspace.suite[1].name = "B";
      workspace.runs.unshift({ name: "B" });
      return db.write(workspace);
    });
    assert.equal(saved.merged, true);
    assert.equal(
      await a.evaluate(async () => {
        workspace.suite[1].name = "conflict";
        try {
          await db.write(workspace);
        } catch (e) {
          return e.name;
        }
      }),
      "ConflictError",
    );
    const data = await b.evaluate(() => db.read());
    assert.deepEqual(
      data.suite.map((s) => s.name),
      ["A", "B"],
    );
    assert.deepEqual(
      data.runs.map((r) => r.name),
      ["B", "A", "initial"],
    );
    const restored = await b.evaluate(async () =>
      db.restore((await db.backups())[0].revision),
    );
    assert.deepEqual(
      restored.suite.map((s) => s.name),
      ["A", "b"],
    );
    assert.deepEqual(restored.runs, data.runs);
    await b.evaluate(() => db.clearBackups());
    assert.deepEqual(await b.evaluate(() => db.backups()), []);
  },
);
