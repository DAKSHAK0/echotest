#!/usr/bin/env node
import { lstat, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { evaluateWithRetry, validate, endpoint } from "./engine.mjs";
import { generateScenarios } from "./ai.mjs";
import { reportHTML, compareRuns } from "./reports.mjs";

const help = `EchoTest | Node 22+
  echotest init [suite.json]
  echotest run [suite.json] [--demo] [--name LABEL] [--retries 0-3]
               [--input-price USD --output-price USD] [--ai]
  echotest generate "Business description" [--language English] [--count 3] [--ai]
  echotest compare baseline.json candidate.json
  echotest report run.json [--baseline baseline.json]

Use --out FILE to create a new file instead of writing to stdout (except init).
For a real run set AGENT_URL, optional AGENT_KEY and AGENT_MODEL for chat.
Prices are USD per million tokens. --ai enables a separate AI endpoint using
AI_URL, AI_MODEL, optional AI_KEY. Treat generated suites and reports as private.
Exit codes: 0 success, 1 failed checks or regressions, 2 configuration error.`;

const flags = {
  init: [],
  run: ["demo", "name", "retries", "input-price", "output-price", "ai", "out"],
  generate: ["count", "language", "ai", "out"],
  compare: ["out"],
  report: ["baseline", "out"],
};
const options = {
  help: { type: "boolean", short: "h" },
  ...Object.fromEntries(
    Object.values(flags)
      .flat()
      .map((k) => [
        k,
        { type: ["demo", "ai"].includes(k) ? "boolean" : "string" },
      ]),
  ),
};
function num(value, flag, min = 0, max = Infinity, integer = false) {
  const n = Number(value);
  if (
    !String(value).trim() ||
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (integer && !Number.isInteger(n))
  )
    throw Error("Invalid value for --" + flag);
  return n;
}
function aiConfig(enabled) {
  if (!enabled) return undefined;
  const { AI_URL: url, AI_MODEL: model, AI_KEY: key } = process.env;
  if (!url || !model?.trim()) throw Error("--ai needs AI_URL and AI_MODEL.");
  return { url: endpoint(url), model, key };
}
async function load(path) {
  const content = await readFile(path, "utf8");
  try {
    return JSON.parse(content);
  } catch {
    throw Error("Invalid JSON in " + path);
  }
}
async function output(value, path) {
  const text =
    typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n";
  if (!path) return process.stdout.write(text);
  await writeFile(path, text, { flag: "wx", mode: 0o600 });
  console.error("Saved " + path);
}
function runConfig(v) {
  const { AGENT_URL: url, AGENT_KEY: key, AGENT_MODEL: model } = process.env;
  const retries = num(v.retries ?? 0, "retries", 0, 3, true);
  if (v.demo) {
    if (
      v.ai ||
      v["input-price"] !== undefined ||
      v["output-price"] !== undefined
    )
      throw Error("Demo mode is offline and does not use --ai or prices.");
    return { retries };
  }
  if (!url) throw Error("Set AGENT_URL or explicitly use --demo.");
  const config = {
    url: endpoint(url),
    key,
    model,
    type: model ? "chat" : "webhook",
    retries,
    ai: aiConfig(v.ai),
  };
  if (v["input-price"] !== undefined || v["output-price"] !== undefined) {
    if (!model) throw Error("Token prices require chat mode with AGENT_MODEL.");
    config.inputPrice = num(v["input-price"], "input-price");
    config.outputPrice = num(v["output-price"], "output-price");
  }
  return config;
}
async function main() {
  const { positionals: args, values: v } = parseArgs({
    allowPositionals: true,
    options,
  });
  if (v.help) return console.log(help);
  // v1 accepted a positional suite filename and no explicit subcommand.
  const cmd = !args.length || args[0].endsWith(".json") ? "run" : args.shift();
  if (!Object.hasOwn(flags, cmd))
    throw Error("Unknown command. See echotest --help.");
  for (const k of Object.keys(v)) {
    if (!flags[cmd].includes(k))
      throw Error("--" + k + " is not supported by " + cmd);
    if (typeof v[k] === "string" && !v[k].trim()) throw Error("Empty --" + k);
  }
  if (
    cmd === "compare"
      ? args.length !== 2
      : args.length > 1 ||
        (!args.length && ["generate", "report"].includes(cmd))
  )
    throw Error("Incorrect arguments for " + cmd + ". See echotest --help.");
  // Reject an existing destination before sending paid requests. Keep wx on
  // the actual write to protect against races and concurrent invocations.
  if (v.out) {
    try {
      await lstat(v.out);
      throw Error("File exists. Choose a new output path.");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const path = args[0] ?? "suite.json";
  if (cmd === "init") {
    return output(
      validate(await load(new URL("./suite.json", import.meta.url))),
      path,
    );
  }
  if (cmd === "generate") {
    const scenarios = await generateScenarios(
      path,
      v.language ?? "English",
      num(v.count ?? 3, "count", 1, 10, true),
      aiConfig(v.ai),
    );
    return output(validate(scenarios), v.out);
  }
  if (cmd === "report") {
    return output(
      reportHTML(
        await load(path),
        v.baseline ? await load(v.baseline) : undefined,
      ),
      v.out,
    );
  }
  if (cmd === "compare") {
    const diff = compareRuns(await load(path), await load(args[1]));
    await output(diff, v.out);
    if (!diff.comparable)
      throw Error(
        "No unchanged scenarios in common. Review the comparison before setting a baseline.",
      );
    return diff.regressions ? 1 : 0;
  }

  const config = runConfig(v);
  const suite = validate(await load(path));
  if (suite.some((s) => s.reference) && !config.ai)
    throw Error(
      "Reference checks require --ai. Review the suite before sharing conversations with an AI judge.",
    );
  if (suite.some((s) => s.audio) && config.type !== "webhook")
    throw Error("Audio scenarios require a webhook.");
  const results = [];
  for (const scenario of suite)
    results.push(await evaluateWithRetry(scenario, config));
  const demo = !!v.demo;
  const name = v.name ?? (demo ? "Demo agent" : config.model || "Webhook");
  await output({ demo, name, date: new Date(), results }, v.out);
  return results.some((r) => r.status !== "Passed") ? 1 : 0;
}
try {
  const status = await main();
  if (typeof status === "number") process.exitCode = status;
} catch (error) {
  console.error(
    "EchoTest:",
    error.code === "EEXIST"
      ? "File exists. Choose a new output path."
      : error.message,
  );
  process.exitCode = 2;
}
