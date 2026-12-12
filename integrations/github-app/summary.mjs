import { readFileSync } from "node:fs";
import { gateRun } from "../../gate.mjs";
const [file, pr, sha, base] = process.argv.slice(2);
if (!/^[1-9]\d{0,8}$/.test(pr) || !/^[0-9a-f]{40}$/.test(sha))
  throw Error("Invalid PR number or SHA");
const report = JSON.parse(readFileSync(file, "utf8"));
if (report.demo !== false) throw Error("Provide a staging report");
const baseline = base ? JSON.parse(readFileSync(base, "utf8")) : undefined;
if (base && baseline?.demo !== false) throw Error("Provide a staging baseline");
const { passed, metrics: m } = gateRun(
  report,
  { minimum_pass_rate: 100 },
  baseline,
);
console.log(
  [
    "echotest-v1",
    pr,
    sha,
    passed ? "pass" : "block",
    m.passed,
    m.total,
    m.errors,
    m.flaky,
    m.p95Ms === null ? "na" : Math.round(m.p95Ms),
    ...(baseline
      ? [
          "vs",
          baseline.results.filter((r) => r.status === "Passed").length,
          baseline.results.length,
          m.regressions,
        ]
      : []),
  ].join("-"),
);
