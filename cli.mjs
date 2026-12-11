#!/usr/bin/env node
import { lstat, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { evaluateWithRetry, validate, endpoint } from "./engine.mjs";
import { generateScenarios } from "./ai.mjs";
import { resolve } from "node:path";
import { gateRun, validatePolicy, junitXML } from "./gate.mjs";
import { reportHTML, validateReport } from "./reports.mjs";

const help = `EchoTest | Node 22+
  echotest init [suite.json]
  echotest run [suite.json] [--demo] [--name LABEL] [--retries 0-3]
               [--repeat 1-100] [--retry-on transient|all] [--baseline FILE]
               [--input-price USD --output-price USD] [--ai]
  echotest gate run.json [--baseline FILE]
  echotest generate "Business description" [--language English] [--count 3] [--ai]
  echotest compare baseline.json candidate.json
  echotest report run.json [--baseline baseline.json]

Run, compare and gate accept --strict, --config policy.yaml, --reject-flaky,
and --junit results.xml. Use a JSON or YAML suite with run.
Override --min-pass-rate %, --min-coverage %, --max-regressions N,
--max-flaky-tests N, --max-p95-ms MS, or --max-error-rate %.
Use --out FILE to create a new file instead of writing to stdout (except init).
For a real run set AGENT_URL, optional AGENT_KEY and AGENT_MODEL for chat.
Prices are USD per million tokens. --ai enables a separate AI endpoint using
AI_URL, AI_MODEL, optional AI_KEY. Treat generated suites and reports as private.
Exit codes: 0 success, 1 failed checks or regressions, 2 configuration error.`;

const thresholdFlags = {
  "min-pass-rate": "minimum_pass_rate",
  "min-coverage": "minimum_coverage",
  "max-regressions": "maximum_regressions",
  "max-flaky-tests": "maximum_flaky_tests",
  "max-p95-ms": "maximum_p95_latency_ms",
  "max-error-rate": "maximum_error_rate",
};
const gateFlags = [
  "config",
  "strict",
  "reject-flaky",
  "junit",
  ...Object.keys(thresholdFlags),
];
const flags = {
  init: [],
  run: [
    ...gateFlags,
    "baseline",
    "repeat",
    "retry-on",
    "demo",
    "name",
    "retries",
    "input-price",
    "output-price",
    "ai",
    "out",
  ],
  generate: ["count", "language", "ai", "out"],
  compare: ["out", ...gateFlags],
  gate: ["out", "baseline", ...gateFlags],
  report: ["baseline", "out"],
};
const options = {
  help: { type: "boolean", short: "h" },
  ...Object.fromEntries(
    Object.values(flags)
      .flat()
      .map((k) => [
        k,
        {
          type: ["demo", "ai", "strict", "reject-flaky"].includes(k)
            ? "boolean"
            : "string",
        },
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
  if (/\.ya?ml$/i.test(String(path))) {
    const { parse } = await import("yaml");
    try {
      return parse(content, {
        schema: "core",
        maxAliasCount: 0,
        uniqueKeys: true,
        logLevel: "error",
      });
    } catch {
      throw Error("Invalid YAML in " + path);
    }
  }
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
async function settings(path) {
  if (!path) return {};
  const data = await load(path);
  const allowed = [
    "schemaVersion",
    "suite",
    "repeat",
    "retries",
    "retry_on",
    "quality_gate",
  ];
  if (
    !data ||
    Array.isArray(data) ||
    typeof data !== "object" ||
    Object.keys(data).some((k) => !allowed.includes(k))
  )
    throw Error("Unsupported config. Set thresholds inside quality_gate.");
  if (data.schemaVersion !== undefined && data.schemaVersion !== 2)
    throw Error("Unsupported config version.");
  if (
    data.suite !== undefined &&
    (typeof data.suite !== "string" || !data.suite.trim())
  )
    throw Error("Invalid suite path.");
  for (const k of ["repeat", "retries"])
    if (data[k] !== undefined && !Number.isInteger(data[k]))
      throw Error("Invalid " + k);
  validatePolicy(data.quality_gate);
  return data;
}
function suiteOf(data) {
  if (Array.isArray(data)) return validate(data);
  if (data?.schemaVersion !== 2)
    throw Error("Use an array or schemaVersion 2 with scenarios.");
  return validate(data.scenarios);
}
async function destinations(paths) {
  const names = paths.filter(Boolean).map((p) => resolve(p));
  if (new Set(names).size !== names.length)
    throw Error("Choose distinct output paths.");
  for (const name of names) {
    try {
      await lstat(name);
      throw Error("File exists. Choose a new output path.");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}
function runConfig(v) {
  const { AGENT_URL: url, AGENT_KEY: key, AGENT_MODEL: model } = process.env;
  const retries = num(v.retries ?? 0, "retries", 0, 3, true);
  const repeat = num(v.repeat ?? 1, "repeat", 1, 100, true);
  const retryOn = v["retry-on"] ?? "transient";
  if (!["transient", "all"].includes(retryOn))
    throw Error("--retry-on must be transient or all");
  if (v.demo) {
    if (
      v.ai ||
      v["input-price"] !== undefined ||
      v["output-price"] !== undefined
    )
      throw Error("Demo mode is offline and does not use --ai or prices.");
    return { retries, repeat, retryOn };
  }
  if (!url) throw Error("Set AGENT_URL or explicitly use --demo.");
  const config = {
    url: endpoint(url),
    key,
    model,
    type: model ? "chat" : "webhook",
    retries,
    repeat,
    retryOn,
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
  const cmd =
    !args.length || /\.(json|ya?ml)$/i.test(args[0]) ? "run" : args.shift();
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
        (!args.length && ["generate", "report", "gate"].includes(cmd))
  )
    throw Error("Incorrect arguments for " + cmd + ". See echotest --help.");
  // Reject an existing destination before sending paid requests. Keep wx on
  // the actual write to protect against races and concurrent invocations.
  await destinations([v.out, v.junit]);
  const cfg = await settings(v.config);
  const path = args[0] ?? cfg.suite ?? "suite.json";
  const thresholds = { ...cfg.quality_gate };
  for (const [flag, key] of Object.entries(thresholdFlags)) {
    if (v[flag] !== undefined) thresholds[key] = num(v[flag], flag);
  }
  validatePolicy(thresholds);
  if (v["reject-flaky"]) thresholds.maximum_flaky_tests = 0;
  if (v.strict)
    Object.assign(thresholds, {
      minimum_coverage: 100,
      maximum_flaky_tests: 0,
      maximum_regressions: 0,
      fail_on_removed_tests: true,
    });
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
  const baseline = v.baseline
    ? await load(v.baseline)
    : cmd === "compare"
      ? await load(path)
      : undefined;
  if (baseline !== undefined) validateReport(baseline);
  else if (
    v["min-coverage"] !== undefined ||
    v["max-regressions"] !== undefined
  )
    throw Error("Supply --baseline for coverage and regression thresholds.");
  if (cmd === "gate" || cmd === "compare") {
    const run = await load(cmd === "gate" ? path : args[1]);
    // Bare compare protects existing coverage and stability independently of
    // the candidate's absolute success rate. Use gate for absolute checks.
    const comparisonOnly = cmd === "compare" && !v.config && !v.strict;
    const verdict = gateRun(
      run,
      comparisonOnly
        ? {
            minimum_pass_rate: 0,
            maximum_p95_latency_ms: Number.MAX_SAFE_INTEGER,
            maximum_error_rate: 100,
            ...thresholds,
          }
        : thresholds,
      baseline,
    );
    const { comparison, ...gate } = verdict;
    if (v.junit) await output(junitXML(run, gate), v.junit);
    await output(cmd === "gate" ? verdict : { ...comparison, gate }, v.out);
    return gate.passed ? 0 : 1;
  }
  const config = runConfig({
    repeat: cfg.repeat,
    retries: cfg.retries,
    "retry-on": cfg.retry_on,
    ...v,
  });
  const suite = suiteOf(await load(path));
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
  const run = {
    schemaVersion: 2,
    demo,
    name,
    date: new Date().toISOString(),
    results,
  };
  const policy = v.config
    ? thresholds
    : { minimum_pass_rate: 100, ...thresholds };
  const { comparison, ...gate } = gateRun(run, policy, baseline);
  if (v.junit) await output(junitXML(run, gate), v.junit);
  await output({ ...run, gate }, v.out);
  if (!gate.passed) console.error(gate.failures.join("\n"));
  return gate.passed ? 0 : 1;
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
