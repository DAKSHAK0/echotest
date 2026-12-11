// Offline minimization of ordinary EchoTest JSON reports, not an anonymity guarantee.
import { validateReport } from "./reports.mjs";

const omitted = new Set([
  "audio",
  "audiourl",
  "audioclip",
  "voicedata",
  "audiobase64",
  "inputaudio",
  "outputaudio",
  "audiooutput",
  "audioinput",
  "clip",
  "clips",
  "recording",
  "recordings",
  "rawaudio",
  "audiodata",
  "pcm",
  "wav",
  "token",
  "apikey",
  "key",
  "secret",
  "password",
  "authorization",
  "headers",
  "credentials",
  "accesskey",
  "accesstoken",
  "bearertoken",
  "cookie",
  "config",
  "settings",
  "url",
  "endpoint",
  "email",
  "emailaddress",
  "phone",
  "mobile",
  "phonenumber",
  "mobilenumber",
  "fullname",
  "firstname",
  "lastname",
  "customername",
  "patientname",
  "address",
  "billingaddress",
  "postaladdress",
  "dob",
  "dateofbirth",
  "ssn",
  "aadhaar",
  "cardnumber",
  "creditcard",
  "cvv",
]);

function mask(text) {
  return text
    .replace(/data:audio\/[^\s"']+/gi, "[audio removed]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[link]")
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, "[credential]")
    .replace(/\b(?:sk-|ghp_|github_pat_)[A-Za-z0-9_-]{8,}/gi, "[credential]")
    .replace(
      /\b(?:api[-_ ]?key|password|access[-_ ]?token|secret)["']?\s*[:=]\s*["']?[^\s,;"']+/gi,
      "[credential]",
    )
    .replace(
      /[\p{L}\p{N}._%+-]{1,128}@[\p{L}\p{N}.-]{1,253}\.[\p{L}]{2,63}/gu,
      "[email]",
    )
    .replace(
      /\b(?:my name is|full name\s*[:=])\s+[\p{L}\p{M}'-]+(?:[ ]+[\p{L}\p{M}'-]+){0,3}/giu,
      "[name]",
    )
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[identifier]")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, "[date]")
    .replace(/(?:\+|\()?\d(?:[ \t().-]{0,4}\d){8,18}(?!\d)/g, "[number]")
    .replace(/\b\d{3}[-. ]\d{4}\b/g, "[number]");
}

function scrub(value) {
  if (typeof value === "string") return mask(value);
  if (Array.isArray(value)) return value.map(scrub);
  if (!value || typeof value !== "object") return value;
  const entries = [];
  for (const [key, item] of Object.entries(value)) {
    const field = key.toLowerCase().replace(/[^a-z]/g, "");
    if (omitted.has(field)) continue;
    entries.push([mask(key), scrub(item)]);
  }
  return Object.fromEntries(entries);
}

export function redactReport(run) {
  validateReport(run);
  const output = scrub(run);
  // Preserve only well-formed run timestamps. Dates in conversations remain masked.
  if (
    typeof run.date === "string" &&
    /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?Z)?$/.test(run.date)
  )
    output.date = run.date;
  output.redacted = true;
  const names = new Set();
  for (const [i, r] of output.results.entries()) {
    const s = r.scenario,
      source = run.results[i].scenario;
    if (source.audio) s.audioRemoved = true;
    if (
      source.id &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(source.id)
    )
      s.id = source.id;
    else if (s.id !== source.id) delete s.id;
    const name = s.name;
    let j = 2;
    while (names.has(s.name)) s.name = name + " (" + j++ + ")";
    names.add(s.name);
  }
  return validateReport(output);
}

async function cli() {
  const load = (name) => import("node:" + name);
  const { pathToFileURL } = await load("url");
  if (import.meta.url !== pathToFileURL(process.argv[1]).href) return;
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || !output || extra.length)
    throw Error("Usage: node redaction.mjs input.json output.json");
  const { readFile, writeFile } = await load("fs/promises");
  const raw = await readFile(input, "utf8");
  let run;
  try {
    run = JSON.parse(raw);
  } catch {
    throw Error("Invalid JSON report.");
  }
  const clean = redactReport(run);
  await writeFile(output, JSON.stringify(clean, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
}
if (
  typeof process !== "undefined" &&
  process.versions?.node &&
  process.argv?.[1]?.endsWith("redaction.mjs")
) {
  cli().catch((error) => {
    console.error(
      error.code === "EEXIST"
        ? "Choose a new output file."
        : error.code
          ? "File operation failed (" + error.code + ")."
          : error.message,
    );
    process.exitCode = 2;
  });
}
