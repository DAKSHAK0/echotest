// Only numeric metrics and fixed labels are safe to copy to public CI logs.
export function summary(gate, demo) {
  const { passed, total, errors, flaky, p95Ms } = gate.metrics;
  return [
    "## EchoTest · " +
      (demo ? "Offline smoke test" : "Staging") +
      " · " +
      (gate.passed ? "Passed" : "Failed"),
    "",
    "| Stable passes | Errors | Flaky | P95 latency |",
    "| --- | --- | --- | --- |",
    "| " +
      passed +
      "/" +
      total +
      " | " +
      errors +
      " | " +
      flaky +
      " | " +
      (p95Ms == null ? "Unavailable" : p95Ms + " ms") +
      " |",
    "",
  ].join("\n");
}

// Slack-compatible incoming webhook. Keep the URL in the CI secret store.
export async function notifyFailure(gate, destination, send = fetch) {
  if (gate.passed) return;
  const url = new URL(destination);
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw Error("Expected a trusted HTTPS webhook.");
  const { passed, total, errors, flaky } = gate.metrics;
  const text =
    "EchoTest staging gate failed. Stable passes " +
    passed +
    "/" +
    total +
    ", errors " +
    errors +
    ", flaky " +
    flaky +
    ". Review the scheduled job.";
  const result = await send(url, {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) throw Error("Webhook rejected notification.");
}
