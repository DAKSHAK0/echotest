#!/usr/bin/env node
import { createHmac, sign, timingSafeEqual } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
function jwt(appId, pem) {
  const now = Math.floor(Date.now() / 1000);
  const data =
    enc({ alg: "RS256", typ: "JWT" }) +
    "." +
    enc({ iss: appId, iat: now - 60, exp: now + 480 });
  return (
    data +
    "." +
    sign("RSA-SHA256", Buffer.from(data), pem).toString("base64url")
  );
}
const positive = (n) => Number.isSafeInteger(n) && n > 0;
export function githubApp(config, request = fetch) {
  const { appId, pem, secret, repo, workflowId, installationId } = config;
  if (
    ![appId, workflowId, installationId].every(positive) ||
    !pem ||
    !secret ||
    secret.length < 32 ||
    !/^[-\w]+\/[\w.-]+$/.test(repo) ||
    repo.endsWith("/..") ||
    repo.endsWith("/.")
  )
    throw Error("Invalid GitHub App configuration");
  const root = "/repos/" + repo;
  const inflight = new Set();
  const completed = new Map();
  async function deliver(event) {
    const run = event.workflow_run,
      branch = event.repository?.default_branch;
    if (
      event.action !== "completed" ||
      event.repository?.full_name !== repo ||
      event.installation?.id !== installationId ||
      run?.workflow_id !== workflowId ||
      run.event !== "workflow_dispatch" ||
      run.status !== "completed" ||
      !["success", "failure"].includes(run.conclusion) ||
      !positive(run.id) ||
      !positive(run.run_attempt) ||
      !branch ||
      run.head_branch !== branch ||
      run.head_repository?.full_name !== repo ||
      !/^[a-f0-9]{40}$/.test(run.head_sha) ||
      !(Math.abs(Date.now() - Date.parse(run.updated_at)) < 15 * 60 * 1000)
    )
      return;
    const scope = run.id + "-" + run.run_attempt;
    for (const [key, expiry] of completed)
      if (Date.now() >= expiry) completed.delete(key);
    if (inflight.has(scope) || completed.has(scope)) return;
    inflight.add(scope);
    try {
      const signal = AbortSignal.timeout(8500);
      async function api(path, token, payload) {
        const response = await request("https://api.github.com" + path, {
          method: payload ? "POST" : "GET",
          headers: {
            Authorization: "Bearer " + token,
            Accept: "application/vnd.github+json",
            "User-Agent": "EchoTest-App",
            "Content-Type": "application/json",
          },
          body: payload ? JSON.stringify(payload) : undefined,
          signal,
          redirect: "error",
        });
        if (!response.ok) throw Error("GitHub API failure");
        return response.json();
      }
      const { token } = await api(
        "/app/installations/" + installationId + "/access_tokens",
        jwt(appId, pem),
        {
          repositories: [repo.split("/")[1]],
          permissions: {
            actions: "read",
            contents: "read",
            pull_requests: "write",
          },
        },
      );
      if (!token) throw Error("Missing token");
      const get = (route) => api(root + route, token);
      const [head, page] = await Promise.all([
        get("/commits/" + encodeURIComponent(branch)),
        get(
          "/actions/runs/" +
            run.id +
            "/attempts/" +
            run.run_attempt +
            "/jobs?per_page=100",
        ),
      ]);
      if (head.sha !== run.head_sha || page.total_count > 100) return;
      const candidates = page.jobs.filter(
        (job) =>
          job.name.startsWith("echotest-v1-") && job.conclusion === "success",
      );
      if (candidates.length !== 1) return;
      const parsed =
        /^echotest-v1-([1-9]\d{0,8})-([a-f0-9]{40})-(pass|block)-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,8}|na)(?:-vs-(\d{1,3})-(\d{1,3})-(\d{1,3}))?$/.exec(
          candidates[0].name,
        );
      if (!parsed) return;
      const [
        ,
        pr,
        sha,
        status,
        passed,
        total,
        errors,
        flaky,
        latency,
        previous,
        count,
        regressions,
      ] = parsed;
      if (
        (count &&
          (+count < 1 ||
            +count > 100 ||
            +previous > +count ||
            +regressions > +count)) ||
        +total > 100 ||
        +total < 1 ||
        +passed > +total ||
        +errors > +total ||
        +flaky > +total
      )
        return;
      const marker = "<!-- echotest-" + scope + " -->";
      const comments = "/issues/" + pr + "/comments";
      const [pull, recent] = await Promise.all([
        get("/pulls/" + pr),
        get(comments + "?per_page=100&sort=created&direction=desc"),
      ]);
      if (
        pull.state !== "open" ||
        pull.head.sha !== sha ||
        pull.base.ref !== branch ||
        recent.some(
          (c) =>
            c.performed_via_github_app?.id === appId &&
            c.body?.includes(marker),
        )
      )
        return;
      const body = [
        marker,
        "### EchoTest · " + (status === "pass" ? "Passed" : "Blocked"),
        "",
        "Staging evaluation for PR head `" + sha.slice(0, 12) + "`.",
        "",
        "| Passing | Errors | Flaky | p95 |",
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
          (latency === "na" ? "—" : latency + " ms") +
          " |",
        "",
        ...(count
          ? [
              "Baseline passed " +
                previous +
                "/" +
                count +
                " · " +
                regressions +
                " regressions.",
              "",
            ]
          : []),
        "[Trusted workflow run](https://github.com/" +
          repo +
          "/actions/runs/" +
          run.id +
          "/attempts/" +
          run.run_attempt +
          ")",
      ].join("\n");
      await api(root + comments, token, { body });
      completed.set(scope, Date.now() + 30 * 60 * 1000);
    } finally {
      inflight.delete(scope);
    }
  }
  return createServer({ requestTimeout: 10000 }, async (req, res) => {
    const end = (status) => {
      res.writeHead(status);
      res.end();
    };
    if (req.method !== "POST" || req.url !== "/webhook") return end(404);
    try {
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 1024 * 1024) return end(413);
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      const expected = Buffer.from(
        "sha256=" + createHmac("sha256", secret).update(bytes).digest("hex"),
      );
      const given = Buffer.from(req.headers["x-hub-signature-256"] || "");
      if (expected.length !== given.length || !timingSafeEqual(expected, given))
        return end(401);
      if (req.headers["x-github-event"] === "workflow_run")
        await deliver(JSON.parse(bytes));
      end(204);
    } catch (e) {
      end(e instanceof SyntaxError ? 400 : 502);
    }
  });
}

if (
  process.argv[1] &&
  pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
) {
  const env = process.env;
  githubApp({
    appId: Number(env.GH_APP_ID),
    secret: env.GH_WEBHOOK_SECRET,
    repo: env.GH_REPOSITORY,
    workflowId: Number(env.GH_WORKFLOW_ID),
    installationId: Number(env.GH_INSTALLATION_ID),
    pem: readFileSync(env.GH_APP_KEY_FILE),
  }).listen(Number(env.PORT || 3411), "127.0.0.1");
}
