// Only for a local demo booted by compose.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const env = Object.fromEntries(
  readFileSync(".env", "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split(/=(.*)/s)),
);
assert.deepEqual(JSON.parse(env.AGENTS.slice(1, -1)), { lab: { demo: true } });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(10000);
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  p.on("dialog", (d) => d.accept());
  await p.goto("http://127.0.0.1:3220/");
  await click("Studio");
  await click("Team workspace");
  const dialog = p.locator("dialog[open]");
  await dialog
    .locator("input[type=password]")
    .fill(JSON.parse(env.API_USERS.slice(1, -1))[0].token);
  await p.keyboard.press("Enter");
  await click("Queue suite");
  await dialog.getByText(/^Submitted /).waitFor();
  const id = (await dialog.locator("[role=status]").innerText()).split(" ")[1];
  for (let i = 0; i < 15; i++) {
    await click("Refresh");
    const row = dialog.locator(`[title="${id}"]`).locator("..");
    const btn = row.getByText("Import report");
    if (await btn.isVisible()) {
      await btn.click();
      break;
    }
    await p.waitForTimeout(400);
  }
  if (await dialog.isVisible())
    throw Error(await dialog.locator("[role=status]").innerText());
  await click("Dashboard");
  assert.equal(await p.locator("tbody tr").count(), 8);
  assert.equal(await p.getByText("Sample run", { exact: false }).count(), 0);
  console.log(
    "Verified browser to PostgreSQL and back, eight results imported",
  );
} finally {
  await browser.close();
}
