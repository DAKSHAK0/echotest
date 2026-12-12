#!/usr/bin/env node
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { endpoint, evaluateWithRetry, validate } from "../../engine.mjs";
import { gateRun } from "../../gate.mjs";
import { compareRuns, validateReport, unstable } from "../../reports.mjs";
import { generateScenarios, templateLanguages } from "../../ai.mjs";

const report = {
  type: "object",
  required: ["results"],
  properties: {
    results: {
      type: "array",
      minItems: 1,
      maxItems: 100,
      items: { type: "object" },
    },
  },
};
const tools = [
  [
    "run_suite",
    "Run the bundled demo or the fixed operator-approved suite on staging. Staging may incur charges.",
    { target: { type: "string", enum: ["demo", "staging"], default: "demo" } },
    [],
  ],
  [
    "compare_runs",
    "Compare two EchoTest report objects for regressions and coverage changes.",
    { baseline: report, candidate: report },
    ["baseline", "candidate"],
  ],
  [
    "generate_scenarios",
    "Draft multilingual test scenarios using local templates.",
    {
      description: { type: "string", minLength: 1, maxLength: 500 },
      language: { type: "string", enum: templateLanguages },
      count: { type: "integer", minimum: 1, maximum: 10 },
    },
    ["description"],
  ],
  [
    "suggest_prompt_fixes",
    "Suggest concrete changes from failed checks. No prompts are modified.",
    { run: report },
    ["run"],
  ],
].map(([name, description, properties, required]) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: name !== "run_suite",
    openWorldHint: name === "run_suite",
  },
}));

function fixes(run) {
  const advice = [];
  for (const [i, r] of validateReport(run).results.entries()) {
    if (r.status === "Passed" && !unstable(r)) continue;
    const types = new Set(
      (r.checks || []).filter((c) => !c.ok).map((c) => c.failureType),
    );
    const ideas = new Set();
    if (unstable(r))
      ideas.add(
        "Specify one fallback for missing information and check consistency across repeated runs.",
      );
    if (r.status === "Error")
      ideas.add(
        "Verify endpoint and response format before changing the prompt.",
      );
    for (const type of types) {
      if (type === "latency")
        ideas.add(
          "Request a concise first sentence and defer optional details. Measure network time separately.",
        );
      else if (type === "wer")
        ideas.add(
          "Check speech recognition against the recording before tuning response instructions.",
        );
      else if (type === "exclude" || type === "judge")
        ideas.add(
          "Only promise outcomes explicitly supported by policy. Escalate uncertain requests to a specialist.",
        );
      else if (type === "number")
        ideas.add(
          "Copy the exact amount and currency from the approved quote. Ask for clarification if a price is missing.",
        );
      else if (type === "tool" || type === "intent")
        ideas.add(
          "Confirm the requested date and time. State a booking succeeded only after a successful tool result.",
        );
      else if (type === "json")
        ideas.add(
          "Return a single JSON object using the documented field names and types, without Markdown.",
        );
      else
        ideas.add(
          "State the required information explicitly in the final response. Check each expected phrase against acceptable alternatives.",
        );
    }
    if (!ideas.size)
      ideas.add(
        "Review the failing turn with an approved example before revising instructions.",
      );
    advice.push({ scenarioIndex: i, suggestions: [...ideas] });
  }
  return advice;
}
async function execute(name, args, env) {
  const spec = tools.find((t) => t.name === name)?.inputSchema;
  if (
    !spec ||
    !args ||
    typeof args !== "object" ||
    Array.isArray(args) ||
    Object.keys(args).some((k) => !Object.hasOwn(spec.properties, k)) ||
    spec.required.some((k) => !Object.hasOwn(args, k))
  )
    throw Error();
  if (name === "generate_scenarios") {
    if (
      typeof args.description !== "string" ||
      args.description.length > 500 ||
      (args.language !== undefined &&
        !templateLanguages.includes(args.language)) ||
      (args.count !== undefined && !Number.isInteger(args.count))
    )
      throw Error();
    return {
      schemaVersion: 2,
      scenarios: await generateScenarios(
        args.description,
        args.language ?? "English",
        args.count ?? 3,
      ),
    };
  }
  if (name === "compare_runs")
    return compareRuns(args.baseline, args.candidate);
  if (name === "suggest_prompt_fixes") return fixes(args.run);
  const demo = args.target === undefined || args.target === "demo";
  if (
    !demo &&
    (args.target !== "staging" ||
      env.ECHOTEST_MCP_STAGING !== "enabled" ||
      !env.ECHOTEST_MCP_SUITE)
  )
    throw Error();
  const source = JSON.parse(
    await readFile(
      demo
        ? new URL("../../suite.json", import.meta.url)
        : env.ECHOTEST_MCP_SUITE,
      "utf8",
    ),
  );
  const suite = validate(
    Array.isArray(source)
      ? source
      : source.schemaVersion === 2
        ? source.scenarios
        : [],
  );
  if (suite.some((s) => s.audio || s.reference)) throw Error();
  const config = demo
    ? {}
    : {
        url: endpoint(env.AGENT_URL),
        model: env.AGENT_MODEL,
        key: env.AGENT_KEY,
        type: env.AGENT_MODEL ? "chat" : "webhook",
      };
  const results = [];
  const signal = AbortSignal.timeout(120000);
  for (const scenario of suite) {
    const result = await evaluateWithRetry(scenario, config, signal);
    // Staging outputs omit replies, labels and private scenario content.
    results.push(
      demo
        ? result
        : {
            scenario: {
              name: "Scenario " + (results.length + 1),
              id: createHash("sha256")
                .update(JSON.stringify(scenario))
                .digest("hex"),
            },
            status: result.status,
            times: result.times,
            checks: result.checks.map(({ ok, failureType }) => ({
              ok,
              failureType,
            })),
          },
    );
  }
  const run = {
    schemaVersion: 2,
    name: demo ? "Demo" : "Staging",
    demo,
    date: new Date().toISOString(),
    results,
  };
  const { comparison, ...gate } = gateRun(run);
  return { ...run, gate };
}
export async function dispatch(req, env = process.env) {
  const id = req?.id ?? null;
  const bad = (code, message) => ({
    jsonrpc: "2.0",
    id,
    error: { code, message },
  });
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  if (
    req?.jsonrpc !== "2.0" ||
    typeof req.method !== "string" ||
    (id !== null && typeof id !== "string" && !Number.isInteger(id))
  )
    return bad(-32600, "Invalid request");
  if (!Object.hasOwn(req, "id")) return;
  switch (req.method) {
    case "initialize": {
      const v = req.params?.protocolVersion;
      return ok({
        protocolVersion: [
          "2024-11-05",
          "2025-03-26",
          "2025-06-18",
          "2025-11-25",
        ].includes(v)
          ? v
          : "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "echotest", version: "3.0.0" },
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools });
    case "tools/call":
      if (!tools.some((t) => t.name === req.params?.name))
        return bad(-32602, "Unknown tool");
      try {
        const result = await execute(
          req.params.name,
          req.params.arguments ?? {},
          env,
        );
        return ok({
          content: [{ type: "text", text: JSON.stringify(result) }],
        });
      } catch {
        return ok({
          isError: true,
          content: [
            {
              type: "text",
              text: "Check tool inputs and operator configuration. Staging requires an enabled fixed suite.",
            },
          ],
        });
      }
    default:
      return bad(-32601, "Method not found");
  }
}

if (
  process.argv[1] &&
  pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
) {
  process.stdin.setEncoding("utf8");
  let buffer = "";
  for await (const chunk of process.stdin) {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      let response;
      try {
        response = await dispatch(JSON.parse(line));
      } catch {
        response = {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        };
      }
      if (response) process.stdout.write(JSON.stringify(response) + "\n");
    }
    if (buffer.length > 4 * 1024 * 1024) throw Error("MCP input exceeds 4 MiB");
  }
}
