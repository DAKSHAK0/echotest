import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { AccessToken } from "livekit-server-sdk";
import { issueSession } from "./credentials.mjs";
import { fileURLToPath } from "node:url";

const host = "127.0.0.1:3218";
const sdk = buildSync({
  entryPoints: [fileURLToPath(new URL("client.mjs", import.meta.url))],
  bundle: true,
  write: false,
  minify: true,
  platform: "browser",
  format: "iife",
  define: { "process.env.NODE_ENV": '"production"' },
}).outputFiles[0].contents;
const page = readFileSync(
  new URL("../index.html", import.meta.url),
  "utf8",
).replace("</head>", '<script defer src="/sdk.js"></script></head>');
let pending = false;
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.headers.host !== host) return res.writeHead(403).end();
  if (req.method === "GET" && req.url === "/")
    return res
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(page);
  if (req.method === "GET" && req.url === "/sdk.js")
    return res
      .writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
      })
      .end(sdk);
  const match = req.url.match(
    /^\/session\/(openai|livekit|retell|vapi|elevenlabs)$/,
  );
  if (
    req.method !== "POST" ||
    !match ||
    req.headers.origin !== "http://" + host ||
    req.headers["x-echotest"] !== "voice"
  )
    return res.writeHead(403).end();
  if (pending) return res.writeHead(429).end();
  pending = true;
  try {
    const session = await issueSession(match[1], process.env, AccessToken);
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(session));
  } catch (error) {
    const safe = /^(Configure [A-Z_]+|Provider HTTP \d+)$/.test(error.message);
    res
      .writeHead(502)
      .end(
        safe ? error.message : "Check provider configuration and connectivity.",
      );
  } finally {
    pending = false;
  }
}).listen(3218, "127.0.0.1", () =>
  console.log("Open http://" + host + " and choose Voice lab."),
);
