import { createServer } from "node:http";
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { teamPayload } from "./team.mjs";

function fail(status, message) {
  throw Object.assign(Error(message), { status });
}
function short(value, max = 100) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    fail(400, "Check text length.");
  return value.trim();
}
async function body(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    fail(415, "Expected JSON.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) fail(413, "Item exceeds 8 MiB.");
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  fail(400, "Expected a JSON object.");
}
const digest = (token) => createHash("sha256").update(token).digest();
export function teamServer({ members, roles = {}, dir = ".echotest-team" }) {
  const identities = Object.entries(members);
  if (
    !identities.length ||
    new Set(Object.values(members)).size !== identities.length ||
    identities.some(
      ([name, key]) =>
        name !== short(name, 60) ||
        typeof key !== "string" ||
        !/^[\w.-]{32,256}$/.test(key),
    )
  )
    throw Error(
      "Provide distinct member tokens of 32–256 URL-safe characters and names up to 60 characters.",
    );
  if (
    !roles ||
    typeof roles !== "object" ||
    Array.isArray(roles) ||
    Object.entries(roles).some(
      ([name, role]) =>
        !Object.hasOwn(members, name) ||
        !["admin", "editor", "reviewer", "viewer"].includes(role),
    )
  )
    throw Error("Use known team member names and valid roles.");
  const keys = identities.map(([name, key]) => [name, digest("Bearer " + key)]);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "workspace.json");
  let items = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
  if (!Array.isArray(items)) throw Error("Invalid team workspace file.");
  // Mutations are synchronous after the request body is read. One process owns this file.
  function persist(next) {
    const json = JSON.stringify(next);
    if (next.length > 100 || Buffer.byteLength(json) > 32 * 1024 * 1024)
      fail(413, "Workspace full. Remove an old item.");
    const temp = path + "." + randomUUID();
    writeFileSync(temp, json, { mode: 0o600, flag: "wx" });
    renameSync(temp, path);
    items = next;
  }
  const index = readFileSync(new URL("./index.html", import.meta.url));
  return createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    const send = (data, status = 200) => {
      res.writeHead(status);
      res.end(JSON.stringify(data));
    };
    try {
      if (req.url === "/" && req.method === "GET") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return res.end(index);
      }
      if (req.headers["sec-fetch-site"] === "cross-site")
        fail(403, "Use the same origin.");
      if (req.url === "/api/team/ready" && req.method === "GET")
        return send({ service: "EchoTest Team" });
      const match = req.url.match(/^\/api\/team(?:\/([\da-f-]{36}))?$/);
      if (!match) fail(404, "Unknown path.");
      const auth = digest(req.headers.authorization || "");
      const author = keys.find(([, key]) => timingSafeEqual(key, auth))?.[0];
      if (!author) fail(401, "Enter your personal team token.");
      const role = Object.hasOwn(roles, author)
        ? roles[author]
        : Object.keys(roles).length
          ? "viewer"
          : "editor";
      const visible = (item) => !item.private || item.owner === author;
      const id = match[1];
      const method = req.method;
      if (!id && method === "GET")
        return send({
          author,
          role,
          items: items.filter(visible).map(({ data, ...item }) => item),
        });
      if (
        method !== "GET" &&
        (role === "viewer" || (role === "reviewer" && method !== "PATCH"))
      )
        fail(403, "Your role does not permit this action.");
      const input = ["POST", "PUT", "PATCH"].includes(method)
        ? await body(req)
        : {};
      const date = new Date().toISOString();
      function payload(kind) {
        try {
          return teamPayload(kind, input.data);
        } catch {
          fail(400, "Invalid suite or report.");
        }
      }
      if (!id && method === "POST") {
        const item = {
          id: randomUUID(),
          owner: author,
          private: input.private === true,
          name: short(input.name),
          kind: input.kind,
          data: payload(input.kind),
          author,
          date,
          version: 1,
          notes: [],
        };
        persist([item, ...items]);
        return send({ id: item.id }, 201);
      }
      const item = items.find((x) => x.id === id && visible(x));
      if (!item) fail(404, "Item missing. Refresh the workspace.");
      if (method === "GET") return send(item);
      if (req.headers["if-match"] !== '"' + item.version + '"')
        fail(
          412,
          "Someone updated this item. Refresh and review their changes.",
        );
      const next = {
        ...item,
        owner: item.owner ?? item.author,
        version: item.version + 1,
      };
      if (method === "PATCH") {
        if (item.notes.length >= 100) fail(409, "Discussion is full.");
        next.notes = [
          ...item.notes,
          {
            author,
            date,
            text: short(input.text, 2000),
            version: item.version,
          },
        ];
      } else if (method === "PUT" && item.kind === "suite") {
        next.data = payload("suite");
        next.date = date;
        next.author = author;
      } else if (method === "DELETE") {
        if (role !== "admin" && author !== next.owner)
          fail(403, "Only the owner or an administrator can delete this item.");
        persist(items.filter((x) => x !== item));
        return send({ deleted: true });
      } else fail(405, "Unsupported operation.");
      persist(items.map((x) => (x === item ? next : x)));
      send({ version: next.version });
    } catch (err) {
      send(
        { error: err.status ? err.message : "Cannot save the workspace." },
        err.status || 500,
      );
    }
  });
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const named = process.argv.slice(2);
  const generated = !process.env.ECHOTEST_MEMBERS;
  const members = generated
    ? Object.fromEntries(
        (named.length ? named : ["Owner"]).map((name) => [
          name,
          randomBytes(32).toString("hex"),
        ]),
      )
    : JSON.parse(process.env.ECHOTEST_MEMBERS);
  const server = teamServer({
    members,
    roles: JSON.parse(process.env.ECHOTEST_ROLES || "{}"),
    dir: process.env.ECHOTEST_TEAM_DIR,
  });
  server.listen(Number(process.env.PORT || 3211), "127.0.0.1", () => {
    console.log(
      "Open http://127.0.0.1:" + server.address().port + "/ and choose Team.",
    );
    if (generated)
      for (const [name, key] of Object.entries(members))
        console.log("Private token for " + name + "  " + key);
  });
}
