import { readFile } from "node:fs/promises";
import { evaluate, validate, endpoint } from "./engine.mjs";
const { AGENT_URL: url, AGENT_KEY: key, AGENT_MODEL: model } = process.env;
const demo = process.argv.includes("--demo");
if (!demo && !url) throw Error("Set AGENT_URL or explicitly use --demo");
if (!demo) endpoint(url);
const suite = validate(
  JSON.parse(
    await readFile(
      process.argv.slice(2).find((x) => x !== "--demo") || "suite.json",
      "utf8",
    ),
  ),
);
const results = [];
for (const s of suite)
  results.push(
    await evaluate(
      s,
      demo ? {} : { url, key, model, type: model ? "chat" : "webhook" },
    ),
  );
console.log(JSON.stringify({ demo, date: new Date(), results }, null, 2));
process.exitCode = results.some((r) => r.status !== "Passed") ? 1 : 0;
