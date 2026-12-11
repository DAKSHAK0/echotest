import { cases } from "./cases.mjs";
import { reviewAnswer } from "../ai.mjs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

function fingerprint({ question, reference, answer }) {
  return createHash("sha256")
    .update(JSON.stringify([question, reference, answer]))
    .digest("hex");
}

export function reviewSheet() {
  return cases.map(({ id, language, reference, question, answer }) => ({
    id,
    language,
    reference,
    question,
    answer,
    hash: fingerprint({ question, reference, answer }),
    reviewer: null,
    pass: null,
  }));
}

function metrics(rows, threshold) {
  let tp = 0,
    tn = 0,
    fp = 0,
    fn = 0;
  for (const { similarity, grounded, expected } of rows) {
    const predicted = similarity >= threshold && grounded;
    if (predicted && expected) tp++;
    else if (predicted) fp++;
    else if (expected) fn++;
    else tn++;
  }
  return {
    count: rows.length,
    tp,
    tn,
    fp,
    fn,
    accuracy: rows.length ? (tp + tn) / rows.length : null,
    balancedAccuracy:
      tp + fn && tn + fp ? (tp / (tp + fn) + tn / (tn + fp)) / 2 : null,
  };
}

export function benchmark(scores, labels = [], base = 0.8) {
  if (
    !Array.isArray(scores) ||
    !Array.isArray(labels) ||
    !Number.isFinite(base) ||
    base < 0 ||
    base > 1
  )
    throw Error("Invalid benchmark inputs.");
  const sheets = new Map(reviewSheet().map((r) => [r.id, r]));
  const reviewed = new Map();
  const seen = new Set();
  for (const row of labels) {
    const sheet = sheets.get(row?.id);
    if (
      !sheet ||
      sheet.hash !== row.hash ||
      fingerprint(row) !== sheet.hash ||
      sheet.language !== row.language ||
      seen.has(row.id)
    )
      throw Error("Unknown, stale or repeated human review entry.");
    seen.add(row.id);
    if (row.pass === null) continue;
    if (
      typeof row.pass !== "boolean" ||
      typeof row.reviewer !== "string" ||
      !row.reviewer.trim()
    )
      throw Error("A human verdict requires a reviewer and boolean pass.");
    reviewed.set(row.id, row.pass);
  }
  const byId = new Map();
  for (const score of scores) {
    if (
      !sheets.has(score?.id) ||
      byId.has(score.id) ||
      !Number.isFinite(score.similarity) ||
      score.similarity < 0 ||
      score.similarity > 1 ||
      typeof score.grounded !== "boolean"
    )
      throw Error("Invalid judge score or duplicate ID.");
    byId.set(score.id, score);
  }
  const scored = cases
    .filter((r) => byId.has(r.id))
    .map((r) => ({
      ...r,
      ...byId.get(r.id),
      split: r.split,
      language: r.language,
      reviewed: reviewed.has(r.id),
      expected: reviewed.get(r.id) ?? r.suggestedPass,
    }));
  const human = scored.filter((r) => r.reviewed);
  const fit = human.filter((r) => r.split === "calibration");
  const holdout = human.filter((r) => r.split === "holdout");
  // Keep the operating threshold unless a better two-class calibration score exists.
  let threshold = base;
  const both = metrics(fit, base).balancedAccuracy !== null;
  if (both) {
    const cutoffs = Array.from({ length: 101 }, (_, i) => i / 100);
    cutoffs.sort((a, b) => Math.abs(base - a) - Math.abs(base - b));
    for (const cutoff of cutoffs) {
      if (
        metrics(fit, cutoff).balancedAccuracy >
        metrics(fit, threshold).balancedAccuracy
      )
        threshold = cutoff;
    }
  }
  return {
    syntheticCases: cases.length,
    scored: scored.length,
    reviewed: human.length,
    unreviewed: scored.length - human.length,
    baseThreshold: base,
    calibratedThreshold: both ? threshold : null,
    calibration: metrics(fit, threshold),
    humanHoldout: metrics(holdout, threshold),
    humanHoldoutByLanguage: Object.fromEntries(
      [...new Set(cases.map((c) => c.language))].map((language) => [
        language,
        metrics(
          holdout.filter((x) => x.language === language),
          threshold,
        ),
      ]),
    ),
    unreviewedAgreement: metrics(
      scored.filter((r) => !r.reviewed),
      threshold,
    ),
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--sheet")) return reviewSheet();
  let labels = [];
  if (args.includes("--labels"))
    labels = JSON.parse(
      await readFile(args[args.indexOf("--labels") + 1], "utf8"),
    );
  benchmark([], labels);
  if (!args.includes("--live")) {
    if (args.includes("--scores")) {
      const report = JSON.parse(
        await readFile(args[args.indexOf("--scores") + 1], "utf8"),
      );
      return benchmark(report.scores, labels);
    }
    return { mode: "Inventory only. No judge calls or human results.", cases };
  }
  const ai = {
    url: process.env.AI_URL,
    key: process.env.AI_KEY,
    model: process.env.AI_MODEL,
  };
  const scores = [];
  for (const { id, question, answer, reference } of cases) {
    const { similarity, claims } = await reviewAnswer(
      { reference },
      [
        { role: "user", content: question },
        { role: "assistant", content: answer },
      ],
      ai,
    );
    scores.push({ id, similarity, grounded: !claims.length });
  }
  return { model: ai.model, scores, summary: benchmark(scores, labels) };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    console.log(JSON.stringify(await main(), null, 2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
