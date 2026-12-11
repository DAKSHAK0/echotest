import { compareRuns, validateReport, unstable } from "./reports.mjs";

export const defaultPolicy = Object.freeze({
  minimum_pass_rate: 95,
  minimum_coverage: 100,
  maximum_regressions: 0,
  maximum_flaky_tests: 0,
  maximum_p95_latency_ms: 1500,
  maximum_error_rate: 2,
  fail_on_removed_tests: true,
});

export function validatePolicy(overrides = {}) {
  if (!overrides || Array.isArray(overrides) || typeof overrides !== "object")
    throw Error("quality_gate must be a mapping");
  for (const [name, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(defaultPolicy, name))
      throw Error("Unknown quality gate option: " + name);
    if (name === "fail_on_removed_tests") {
      if (typeof value !== "boolean")
        throw Error(name + " must be true or false");
    } else if (
      !Number.isFinite(value) ||
      value < 0 ||
      (/rate$|coverage$/.test(name) && value > 100) ||
      (/tests$|regressions$/.test(name) && !Number.isInteger(value))
    ) {
      throw Error("Invalid quality gate value for " + name);
    }
  }
  return { ...defaultPolicy, ...overrides };
}

// Do not trust an embedded gate or rounded dashboard figures for CI decisions.
export { unstable };

function timings(r) {
  return [...(r.priorAttempts ?? []), ...(r.samples ?? [r])].flatMap(
    (s) => s.times,
  );
}
export function gateRun(run, policy = {}, baseline) {
  const rules = validatePolicy(policy);
  validateReport(run);
  const comparison = baseline == null ? null : compareRuns(baseline, run);
  const rows = run.results;
  const total = rows.length;
  const flaky = rows.filter(unstable).length;
  const passed = rows.filter(
    (r) => r.status === "Passed" && !unstable(r),
  ).length;
  const errors = rows.filter(
    (r) => r.status === "Error" || r.samples?.some((s) => s.status === "Error"),
  ).length;
  const times = rows.flatMap(timings);
  times.sort((a, b) => a - b);
  const metrics = {
    total,
    passed,
    errors,
    flaky,
    passRate: (100 * passed) / total,
    errorRate: (100 * errors) / total,
    p95Ms: times[Math.ceil(times.length * 0.95) - 1] ?? null,
    coverage: comparison
      ? (100 * comparison.comparable) / baseline.results.length
      : null,
    regressions: comparison?.regressions ?? null,
    removed: comparison?.removed ?? null,
    changed: comparison?.changed ?? null,
  };
  const failures = [];
  const check = (name, value, suffix = "") => {
    const min = name.startsWith("minimum_");
    if (value === null || (min ? value < rules[name] : value > rules[name]))
      failures.push(
        name +
          " expected " +
          (min ? "at least " : "at most ") +
          rules[name] +
          suffix +
          ", observed " +
          (value === null ? "no samples" : value + suffix),
      );
  };
  check("minimum_pass_rate", metrics.passRate, "%");
  check("maximum_error_rate", metrics.errorRate, "%");
  check("maximum_flaky_tests", flaky);
  check("maximum_p95_latency_ms", metrics.p95Ms, " ms");
  if (comparison) {
    check("minimum_coverage", metrics.coverage, "%");
    check("maximum_regressions", metrics.regressions);
    if (!comparison.comparable)
      failures.push("No unchanged scenarios in common");
    if (rules.fail_on_removed_tests && metrics.removed)
      failures.push("Removed tests: " + metrics.removed);
  }
  return {
    passed: failures.length === 0,
    failures,
    metrics,
    policy: rules,
    comparison,
  };
}

function xml(v) {
  return String(v)
    .replace(
      /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,
      "",
    )
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

// JUnit intentionally omits the raw conversation, assertion data and endpoint details.
export function junitXML(run, gate) {
  validateReport(run);
  let errors = 0,
    failures = 0;
  const cases = run.results.map((r) => {
    const status = unstable(r) ? "Flaky" : r.status;
    const tag = status === "Error" ? "error" : "failure";
    if (status === "Error") errors++;
    else if (status !== "Passed") failures++;
    const ms = timings(r).reduce((a, b) => a + b, 0);
    const body =
      status === "Passed"
        ? ""
        : `<${tag} type="${xml(status)}" message="${xml(status)}. See the private JSON report."/>`;
    return `  <testcase classname="echotest.scenario" name="${xml(r.scenario.name)}" time="${(ms / 1000).toFixed(3)}">${body}</testcase>`;
  });
  if (gate && !gate.passed) {
    failures++;
    cases.push(
      `  <testcase classname="echotest.policy" name="Quality gate"><failure message="${xml(gate.failures.join("; "))}"/></testcase>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="${xml(run.name || "EchoTest")}" tests="${cases.length}" failures="${failures}" errors="${errors}">
${cases.join("\n")}
</testsuite>
`;
}
