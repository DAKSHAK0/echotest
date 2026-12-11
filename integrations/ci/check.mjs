import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gateRun } from "../../gate.mjs";
import { notifyFailure, summary } from "./summary.mjs";

const flags = process.argv.slice(2);
if (flags.some((f) => !["--staging", "--notify", "--junit"].includes(f))) {
  console.error("Expected --staging, --notify or --junit.");
  process.exit(2);
}
const staging = flags.includes("--staging");
if (flags.includes("--notify") && !staging) {
  console.error("Notifications require --staging.");
  process.exit(2);
}
const args = ["cli.mjs", "run", "--config", "examples/policy.yaml"];
if (!staging) args.push("--demo");
if (flags.includes("--junit")) args.push("--junit", "echotest-junit.xml");
const env = { ...process.env };
delete env.ECHOTEST_WEBHOOK;
const child = spawnSync(process.execPath, args, {
  cwd: fileURLToPath(new URL("../../", import.meta.url)),
  encoding: "utf8",
  maxBuffer: 4 * 1024 * 1024,
  env,
});
try {
  if (![0, 1].includes(child.status))
    throw Error("Check Node 22+, npm ci, agent settings and output paths.");
  const run = JSON.parse(child.stdout);
  const gate = gateRun(run, run.gate.policy);
  if (gate.passed !== (child.status === 0))
    throw Error("Inconsistent gate decision.");
  const markdown = summary(gate, run.demo);
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  process.exitCode = child.status;
  if (flags.includes("--notify") && !gate.passed) {
    try {
      await notifyFailure(gate, process.env.ECHOTEST_WEBHOOK);
    } catch {
      console.error("Notification failed. Check webhook settings.");
    }
  }
} catch {
  // The raw report and subprocess errors may contain sensitive agent data.
  console.error(
    "EchoTest could not evaluate the gate. Check dependencies, settings and output paths locally.",
  );
  process.exitCode = 2;
}
