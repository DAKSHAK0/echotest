// Run after npm run build. Use Playwright's installed browsers by default.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, firefox, webkit } from "playwright-core";

const html = await readFile(new URL("../index.html", import.meta.url));
const engines = { chromium, firefox, webkit };
const names = process.argv.slice(2);
if (!names.length) names.push("chromium");

async function exercise(name, origin) {
  assert(Object.hasOwn(engines, name), "Choose chromium, firefox or webkit");
  const browser = await engines[name].launch({
    headless: true,
    ...(name === "chromium" && process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {}),
  });
  const context = await browser.newContext();
  const errors = [];
  context.on("page", (page) =>
    page.on("pageerror", (error) => errors.push(error.message)),
  );
  context.setDefaultTimeout(12000);
  const button = (p, label) =>
    p.getByRole("button", { name: label, exact: true });
  const click = (p, label) => button(p, label).click();
  const close = (p) => p.locator("dialog[open] [data-action=close]").click();
  const expectText = async (p, selector, pattern) => {
    await p.locator(selector).filter({ hasText: pattern }).first().waitFor();
  };
  const dashboard = async (p) => {
    await p.goto(origin);
    await button(p, "Run tests").waitFor();
  };
  const scenarios = async (p) => {
    await dashboard(p);
    await click(p, "Scenarios");
  };
  const rename = async (p, from, to) => {
    await click(p, "Edit " + from);
    await p.locator('dialog [name="name"]').fill(to);
    await click(p, "Save scenario");
    await button(p, "Edit " + to).waitFor();
  };
  // Reading the recovery list waits for outstanding saves in this tab.
  const flush = async (p) => {
    await click(p, "Manage backups");
    await expectText(p, "dialog[open]", "Suite recovery");
    await close(p);
  };
  try {
    const a = await context.newPage();
    await dashboard(a);
    assert.equal(await a.locator("tbody tr").count(), 8);
    await click(a, "Quality gate");
    await expectText(a, "#gate-summary", "Blocked");
    await expectText(a, "#gate-summary", "6 of 8 passed");
    await close(a);

    // Use the complete app workflow to persist a report and inspect its baseline.
    await click(a, "Run tests");
    await expectText(a, "#toast", "Run complete");
    await click(a, "Scenarios");
    await flush(a);
    await dashboard(a);
    await click(a, "Quality gate");
    await a.locator("#base-run").selectOption("0");
    await expectText(
      a,
      "#gate-summary",
      /100\.0% coverage · 0 regressions · 0 removed/,
    );
    await close(a);

    const b = await context.newPage();
    await click(a, "Scenarios");
    await scenarios(b);
    await rename(a, "Appointment booking", "Booking A");
    await flush(a);
    await rename(b, "Weekend hours", "Hours B");
    await expectText(b, "#persist", "Combined changes");
    await scenarios(a);
    await button(a, "Edit Booking A").waitFor();
    await button(a, "Edit Hours B").waitFor();

    // Both tabs edit the same ID. The second writer must keep an exportable
    // unsaved copy, while the committed version must survive the next reload.
    await scenarios(b);
    await rename(a, "Booking A", "Booking committed");
    await flush(a);
    await rename(b, "Booking A", "Booking conflict");
    await expectText(b, "#persist", /Another tab changed/);
    await button(b, "Export local suite").waitFor();
    await scenarios(b);
    await button(b, "Edit Booking committed").waitFor();
    assert.equal(await button(b, "Edit Booking conflict").count(), 0);
    await click(b, "Manage backups");
    b.once("dialog", (d) => d.accept());
    await button(b, "Restore").first().click();
    await button(b, "Edit Booking A").waitFor();
    await scenarios(b);
    await button(b, "Edit Hours B").waitFor();
    await button(b, "Edit Booking A").waitFor();
    await click(b, "Run history");
    assert.equal(
      await button(b, "View").count(),
      2,
      "Restoring scenarios must preserve history",
    );

    // Invalid input must leave the last good suite intact.
    await click(b, "Scenarios");
    await click(b, "Import");
    await b.locator("dialog input[type=file]").setInputFiles({
      name: "broken.json",
      mimeType: "application/json",
      buffer: Buffer.from('{"schemaVersion":2,"scenarios":[]}'),
    });
    await b.locator("dialog[open] button.primary").click();
    await expectText(b, "dialog #error", /\S/);
    await close(b);
    await scenarios(b);
    await button(b, "Edit Booking A").waitFor();
    await button(b, "Edit Hours B").waitFor();
    await b.setViewportSize({ width: 390, height: 844 });
    await click(b, "Dashboard");
    assert(
      await b.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "Mobile page overflow",
    );
    assert.deepEqual(errors, []);
    console.log(
      name +
        ": quality gate, persistence, concurrent edits, conflict handling, recovery, import and mobile layout passed",
    );
  } catch (e) {
    console.error(name, errors);
    for (const p of context.pages())
      console.error(
        (
          await p
            .locator("body")
            .innerText({ timeout: 1000 })
            .catch(() => "")
        ).slice(-600),
      );
    throw e;
  } finally {
    await browser.close();
  }
}

const server = createServer((req, res) => {
  if (req.url !== "/") return res.writeHead(404).end();
  res
    .writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    })
    .end(html);
});
await new Promise((resolve, reject) =>
  server.once("error", reject).listen(0, "127.0.0.1", resolve),
);
try {
  const url = "http://127.0.0.1:" + server.address().port + "/";
  for (const name of names) await exercise(name, url);
} finally {
  server.close();
}
