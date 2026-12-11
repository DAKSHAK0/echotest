import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { evaluate, endpoint, validate } from "./engine.mjs";
const suite = validate(
  JSON.parse(await readFile(new URL("suite.json", import.meta.url))),
);
test("demo has two distinct regressions", async () => {
  const r = await Promise.all(suite.map((s) => evaluate(s)));
  assert.deepEqual(
    r.map((x) => x.status),
    [
      "Passed",
      "Failed",
      "Passed",
      "Passed",
      "Passed",
      "Failed",
      "Passed",
      "Passed",
    ],
  );
  assert.equal(r[1].checks[1].ok, false);
  assert.equal(r[5].checks.at(-1).ok, false);
});
test("required phrases use final reply, forbidden phrases use all turns", async () => {
  const result = await evaluate({
    ...suite[0],
    include: ["hold", "CONFIRMED"],
    exclude: ["hold"],
  });
  assert.deepEqual(
    result.checks.map((x) => x.ok),
    [false, true, false, true],
  );
});
test("reject invalid suites and unsafe URL formats", () => {
  for (const value of [
    [],
    [suite[0], suite[0]],
    [{ ...suite[0], limit: 0 }],
    [{ ...suite[0], audio: "abc" }],
    [{ ...suite[0], include: [] }],
  ])
    assert.throws(() => validate(value));
  for (const value of [
    "http://example.org",
    "https://user:pass@example.org",
    "file:///tmp/a",
  ])
    assert.throws(() => endpoint(value));
});
test("cancellation terminates evaluation", async () => {
  await assert.rejects(evaluate(suite[0], {}, AbortSignal.abort()));
});
test("webhook, audio, chat completions and transport errors", async (t) => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    requests.push([req.headers.authorization, JSON.parse(body)]);
    if (req.url === "/fail") res.statusCode = 429;
    res.end(
      JSON.stringify(
        req.url === "/empty"
          ? {}
          : {
              reply: "Confirmed Tuesday",
              choices: [{ message: { content: "CLOSED" } }],
            },
      ),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  assert.equal(
    (await evaluate(suite[0], { url, key: "test" })).status,
    "Passed",
  );
  assert.equal(requests[1][0], "Bearer test");
  assert.equal(requests[1][1].messages[1].content, "Confirmed Tuesday");
  const audio = "data:audio/wav;base64,QUJD";
  await evaluate({ ...suite[4], audio }, { url });
  assert.equal(requests[2][1].audio, audio);
  assert.equal(
    (await evaluate(suite[4], { url, type: "chat", model: "model" })).status,
    "Passed",
  );
  assert.equal(requests[3][1].model, "model");
  assert.equal(
    (await evaluate(suite[4], { url: url + "/fail" })).error,
    "HTTP 429",
  );
  assert.equal(
    (await evaluate(suite[4], { url: url + "/empty" })).status,
    "Error",
  );
});
