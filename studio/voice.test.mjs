import { test } from "node:test";
import assert from "node:assert/strict";
import { validate } from "../engine.mjs";
import {
  calibration,
  ambience,
  impair,
  audioData,
  stressPair,
  robustness,
} from "./stress.mjs";
import {
  indicCases,
  accentCase,
  makeIndic,
  demoIndic,
  breakdown,
  regionalSpeech,
} from "./indic.mjs";

test("ambient profiles are individually reproducible and never require external media", () => {
  for (const profile of ["restaurant", "traffic", "white"]) {
    const sound = ambience(profile, 500);
    assert.deepEqual(sound, ambience(profile, 500));
    assert.ok(sound.some((x) => Math.abs(x) > 0.01));
  }
  assert.notDeepEqual(ambience("traffic", 500), ambience("restaurant", 500));
  assert.deepEqual([...ambience("custom", 5, [1, 2])], [1, 2, 1, 2, 1]);
  assert.throws(() => ambience("custom", 5));
});
test("requested SNR is realized before loss and interruption", () => {
  const input = calibration(1);
  const { variant } = impair(input, { profile: "white", snr: 15 });
  let power = 0,
    noise = 0;
  input.forEach((x, i) => {
    power += x * x;
    noise += (x - variant[i]) ** 2;
  });
  assert.ok(Math.abs(10 * Math.log10(power / noise) - 15) < 0.01);
  assert.ok(
    impair(input, { profile: "none" }).variant.every((x, i) => x === input[i]),
  );
});
test("speech cut, overlapping speaker and frame loss work on sample boundaries", () => {
  const input = new Float32Array(16000).fill(0.2);
  const muted = impair(input, {
    profile: "none",
    at: 0.25,
    offset: 0.5,
  }).variant;
  assert.equal(muted[4000], 0);
  assert.equal(muted[11999], 0);
  assert.equal(muted[12000], input[0]);
  const mixed = impair(
    input,
    { profile: "none", at: 0.5 },
    null,
    new Float32Array(500).fill(0.1),
  ).variant;
  assert.equal(mixed[7999], input[0]);
  assert.equal(mixed[8000], 2 * input[0]);
  assert.equal(mixed[8500], input[0]);
  const lost = impair(input, { loss: 100 });
  assert.equal(lost.lostMs, 1000);
  assert.ok(lost.variant.every((x) => x === 0));
  assert.throws(() => impair(input, { snr: NaN }));
  assert.throws(() => impair(new Float32Array(10)));
});
test("stress pair creates two standard scenarios with mono WAV audio and bounded robustness", async () => {
  const samples = calibration(0.2);
  const wav = await audioData(samples);
  const buffer = Buffer.from(wav.split(",")[1], "base64");
  assert.equal(buffer.readUInt32LE(24), 16000);
  assert.equal(buffer.readUInt32LE(40), samples.length * 2);
  const pair = stressPair(
    {
      name: "Amount",
      language: "Marathi",
      threshold: 10,
      reference: "सव्वा लाख",
      params: { profile: "traffic" },
    },
    [wav, await audioData(impair(samples).variant)],
  );
  assert.equal(pair[0].maxWer, 0.1);
  assert.notEqual(pair[0].audio, pair[1].audio);
  assert.deepEqual(robustness(0.1, 0.35), { delta: 25, score: 65 });
  assert.deepEqual(robustness(1.3, 0.1), { delta: -120, score: 0 });
  assert.equal(robustness(undefined, 0.45), null);
});
test("Indic text suite has distinct valid fixtures with past, future and ambiguous dates", () => {
  const suite = validate(indicCases.map(makeIndic));
  assert.equal(suite.length, 40);
  const field = (k) => new Set(indicCases.map((t) => t[k]));
  assert.equal(field("language").size, 14);
  assert.equal(field("region").size, 16);
  assert.equal(field("category").size, 6);
  const dates = indicCases
    .filter((x) => x.category === "Date")
    .map((x) => x.value);
  for (const target of [
    "2027-01-14",
    "2027-01-16",
    "2027-01-13",
    "2027-01-17",
    "clarify",
  ])
    assert.ok(dates.includes(target));
  assert.ok(indicCases.some((x) => x.value === 25000000));
  assert.ok(indicCases.some((x) => x.value === "110001"));
  const samples = indicCases.map(demoIndic);
  assert.equal(samples.filter((x) => x.status === "Failed").length, 7);
  const grouped = breakdown(samples, "region");
  assert.equal(
    grouped.reduce((sum, x) => sum + x.total, 0),
    40,
  );
});
test("regional uploads aggregate measured WER only and keep missing recordings separate", async () => {
  const item = indicCases[0],
    audio = await audioData(calibration(0.4));
  const scenario = accentCase(item, {
    audio,
    accent: "A",
    reference: item.text,
    maxWer: 0.2,
  });
  assert.throws(() =>
    accentCase(item, { audio, accent: "", reference: item.text, maxWer: 0.2 }),
  );
  const runs = [
    {
      name: "Agent",
      results: [
        { scenario, wer: 0.2 },
        { scenario, wer: 0.4 },
        { scenario },
        { scenario: makeIndic(item) },
      ],
    },
  ];
  const group = regionalSpeech(runs);
  assert.equal(group.length, 1);
  assert.equal(group[0].n, 2);
  assert.equal(group[0].unscored, 1);
  assert.ok(Math.abs(group[0].meanWer - 0.3) < 1e-9);
});
