import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleFlow, runFlow, moveStep, cleanFlow } from "./builder.mjs";
import { sandbox, runMemory } from "./memory.mjs";
import { evaluate, validate } from "../engine.mjs";
import { validateReport } from "../reports.mjs";

test("flow follows match and fallback, preserving route checks for suite replay", async () => {
  const flow = structuredClone(sampleFlow);
  for (const [phrase, end] of [
    ["name", "My name is Maya."],
    ["$80.00?", "Can I talk to a human?"],
  ]) {
    flow.steps[0].phrase = phrase;
    const r = await runFlow(flow);
    assert.equal(r.status, "Passed");
    assert.equal(r.scenario.turns.at(-1), end);
    assert.equal((await evaluate(r.scenario)).status, "Passed");
  }
  flow.steps[2].phrase = "incorrect";
  assert.equal((await runFlow(flow)).status, "Failed");
});
test("builder rejects loops, invalid edges and detached steps", () => {
  const flow = structuredClone(sampleFlow);
  moveStep(flow, 1, 2);
  assert.equal(flow.steps[1].id, "human");
  assert.equal(cleanFlow(flow).steps[0].yes, "book");
  for (const dest of ["ask", "unknown", "end"]) {
    flow.steps[0].yes = dest;
    assert.throws(() => cleanFlow(flow));
  }
});
test("connected branch run sends the observed history once per turn", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_, o) => {
    const { messages } = JSON.parse(o.body);
    calls.push(messages);
    return Response.json({
      choices: [
        {
          message: {
            content: calls.length === 1 ? "What name?" : "Confirmed!",
          },
        },
      ],
    });
  });
  const r = await runFlow(sampleFlow, {
    url: "https://example.invalid",
    type: "chat",
    model: "demo",
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], r.messages.slice(0, -1));
  assert.equal(r.status, "Passed");
});
test("memory sessions use two isolated scopes and never replay previous turns", async (t) => {
  const local = sandbox(),
    calls = [];
  t.mock.method(globalThis, "fetch", async (_, o) => {
    const req = JSON.parse(o.body);
    calls.push(req);
    return Response.json(await local(req.messages, req));
  });
  const r = await runMemory({
    url: "https://example.invalid",
    type: "webhook",
  });
  validateReport(r);
  validate(r.results.map((x) => x.scenario));
  assert.ok(r.results.every((x) => x.status === "Passed"));
  assert.equal(new Set(calls.map((x) => x.scopeId)).size, 2);
  assert.equal(new Set(calls.map((x) => x.sessionId)).size, 7);
  assert.ok(calls.every((x) => x.messages.length === 1));
  assert.doesNotMatch(JSON.stringify(calls[1].messages), /PINE-/);
  assert.doesNotMatch(JSON.stringify(calls[6].messages), /LAKE-/);
});
test("a webhook repeating the old code fails correction, isolation and deletion", async (t) => {
  let stored;
  t.mock.method(globalThis, "fetch", async (_, o) => {
    const prompt = JSON.parse(o.body).messages[0].content;
    stored ??= prompt.match(/PINE-[A-Z0-9]+/)[0];
    return Response.json({
      reply: prompt.startsWith("Remember")
        ? "SAVED"
        : prompt.startsWith("Forget")
          ? "DELETED"
          : stored,
    });
  });
  const r = await runMemory({
    url: "https://example.invalid",
    type: "webhook",
  });
  assert.deepEqual(
    r.results.map((x) => x.status),
    ["Passed", "Passed", "Failed", "Passed", "Failed", "Passed", "Failed"],
  );
});
test(
  "studio browser smoke test",
  { skip: !process.env.CHROMIUM_PATH },
  async (t) => {
    const { buildSync } = await import("esbuild");
    const { chromium } = await import("playwright-core");
    const { readFileSync } = await import("node:fs");
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      headless: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const code = buildSync({
      stdin: {
        contents: `import {open as builder} from './studio/builder.mjs';import {open as memory} from './studio/memory.mjs';
 const ctx={cfg:{},addScenarios(s){window.saved=s},addRun(r){window.run=r}};
 window.memory=()=>memory(ctx);builder(ctx);`,
        resolveDir: process.cwd(),
      },
      write: false,
      bundle: true,
      format: "iife",
    }).outputFiles[0].text;
    await page.setContent(
      "<style>" +
        readFileSync("style.css", "utf8") +
        readFileSync("studio/builder.css", "utf8") +
        "</style><body></body>",
    );
    await page.addScriptTag({ content: code });
    const click = (label) =>
      page.getByRole("button", { name: label, exact: true }).click();
    await page
      .locator('[data-index="1"] strong')
      .dragTo(page.locator('[data-index="2"]'));
    assert.equal(
      await page.locator('[data-index="1"] textarea').inputValue(),
      "Can I talk to a human?",
    );
    await click("Run locally");
    await click("Add path to suite");
    assert.equal(
      await page.evaluate(() => window.saved[0].turns.at(-1)),
      "My name is Maya.",
    );
    await click("Close");
    await page.evaluate(() => window.memory());
    await click("Run sandbox");
    await click("Save memory run");
    assert.equal(await page.evaluate(() => window.run.results.length), 7);
    await page.setViewportSize({ width: 390, height: 830 });
    assert.equal(
      await page
        .locator("dialog[open]")
        .evaluate((d) => d.scrollWidth <= d.clientWidth),
      true,
    );
    assert.deepEqual(errors, []);
  },
);
