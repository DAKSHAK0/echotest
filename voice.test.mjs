import assert from "node:assert/strict";
import { test } from "node:test";
import {
  wordErrorRate,
  voiceEndpoint,
  encodePcm,
  decodePcm,
  speechGate,
} from "./voice.mjs";

test("WER handles punctuation, Indic vowel marks, normalization and mixed scripts", () => {
  assert.equal(wordErrorRate("CAN I reschedule?", "can i reschedule"), 0);
  assert.equal(
    wordErrorRate("धन्यवाद! Friday ठीक है।", "धन्यवाद friday ठीक है"),
    0,
  );
  assert.equal(wordErrorRate("कल मिलेंगे", "काल मिलेंगे"), 0.5);
  assert.equal(wordErrorRate("café", "cafe\u0301"), 0);
});
test("WER measures insertions, deletions and substitutions; bounds work", () => {
  assert.equal(wordErrorRate("one two three", "two four"), 2 / 3);
  assert.equal(wordErrorRate("yes", "no no no"), 3);
  assert.equal(wordErrorRate("", ""), 0);
  assert.equal(wordErrorRate("", "no"), 1);
  assert.throws(() => wordErrorRate("x", "x ".repeat(2501)));
});
test("remote voice endpoints require secure WebSockets", () => {
  assert.equal(
    voiceEndpoint("wss://example.org/voice"),
    "wss://example.org/voice",
  );
  assert.equal(
    voiceEndpoint("ws://127.0.0.1:3210/voice"),
    "ws://127.0.0.1:3210/voice",
  );
  for (const url of [
    "ws://localhost.example.org",
    "ws://agent.invalid",
    "wss://u:p@example.org",
    "https://example.org",
    "?",
  ])
    assert.throws(() => voiceEndpoint(url));
});
test("mono PCM16LE clips amplitudes, round trips and rejects invalid audio", () => {
  const samples = Float32Array.of(-2, -0.25, 0, 0.5, 2);
  const encoded = encodePcm(samples);
  const decoded = decodePcm(encoded);
  assert.equal(decodePcm("AEAAwA==")[0], 0.5);
  assert.equal(decodePcm("AEAAwA==")[1], -0.5);
  decoded.forEach((v, i) =>
    assert.ok(Math.abs(v - Math.max(-1, Math.min(1, samples[i]))) < 0.0001),
  );
  for (const data of ["", "QQ==", null, "A".repeat(65537)])
    assert.throws(() => decodePcm(data));
});
test("silence detector closes each turn once, ignoring short pauses", () => {
  const next = speechGate(200);
  const quiet = new Float32Array(1600),
    speech = quiet.slice().fill(0.2);
  assert.equal(next(quiet, 16000).active, false);
  assert.equal(next(speech, 16000).start, true);
  assert.equal(next(quiet, 16000).commit, false);
  assert.equal(next(speech, 16000).start, false);
  assert.equal(next(quiet, 16000).commit, false);
  assert.equal(next(quiet, 16000).commit, true);
  assert.equal(next(quiet, 16000).commit, false);
  assert.equal(next(speech, 16000).start, true);
});

import { voiceWav, transcribeTurn } from "./voice.mjs";
import { createServer } from "node:http";
test("WAV headers and frame order match recorder sample rate", async () => {
  const clip = voiceWav([encodePcm([0, 0.5]), encodePcm([-0.5])], 48000);
  const buffer = Buffer.from(await clip.arrayBuffer());
  assert.equal(clip.type, "audio/wav");
  assert.equal(buffer.toString("ascii", 0, 4), "RIFF");
  assert.equal(buffer.readUInt32LE(4), 42);
  assert.equal(buffer.readUInt32LE(24), 48000);
  assert.equal(buffer.readUInt32LE(40), 6);
  assert.equal(buffer.readInt16LE(46), 16384);
  assert.equal(buffer.readInt16LE(48), -16383);
});
test("transcription posts WAV and model to opt-in endpoint, validating responses", async (t) => {
  const clip = voiceWav([encodePcm([0, 0.5])], 16000);
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({
      auth: req.headers.authorization,
      body: Buffer.concat(chunks).toString("latin1"),
    });
    res.end(JSON.stringify(req.url === "/bad" ? {} : { text: "Yes." }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const cfg = { clip, url, model: "tiny-test", key: "test-only" };
  assert.equal(await transcribeTurn(cfg), "Yes.");
  assert.equal(calls[0].auth, "Bearer test-only");
  assert.match(calls[0].body, /name="model"\r\n\r\ntiny-test/);
  assert.match(calls[0].body, /filename="turn.wav"/);
  assert.match(calls[0].body, /audio\/wav\r\n\r\nRIFF/);
  await assert.rejects(
    transcribeTurn({ ...cfg, url: url + "/bad" }),
    /transcript/,
  );
  await assert.rejects(
    transcribeTurn({ ...cfg, url: "http://example.org" }),
    /HTTPS/,
  );
});

import { voiceMetrics } from "./voice-metrics.mjs";
test("frame analytics separate wall-clock interruptions from sample silence", () => {
  let now = 0;
  const m = voiceMetrics("remote", () => now);
  m.frame(100, false);
  now = 100;
  m.frame(100, true);
  now = 500;
  m.frame(100, true);
  m.gap(119);
  m.gap(250);
  m.interrupt("speech");
  m.interrupt("manual");
  m.first(250);
  m.first(210);
  const result = m.summary();
  assert.equal(result.silencePct, 66.7);
  assert.equal(result.longestSilenceMs, 200);
  assert.equal(result.captureGaps, 1);
  assert.equal(result.playbackGaps, 1);
  assert.equal(result.estimatedGapMs, 550);
  assert.equal(result.speechInterruptions, 1);
  assert.equal(result.manualInterruptions, 1);
  assert.equal(result.p95Ms, 250);
});
test("SDK metrics record speech overlaps and elapsed speech delay only with available events", () => {
  let now = 0;
  const m = voiceMetrics("openai", () => now);
  m.event("live");
  assert.equal(m.summary().silencePct, null);
  now = 200;
  m.event("user", true);
  now = 500;
  m.event("user", false);
  now = 700;
  m.event("agent", true);
  now = 800;
  m.event("user", true);
  now = 1000;
  m.event("dropout");
  const result = m.summary();
  assert.equal(result.silencePct, 50);
  assert.equal(result.longestSilenceMs, 300);
  assert.equal(result.speechInterruptions, 1);
  assert.equal(result.connectionWarnings, 1);
  assert.equal(result.captureGaps, null);
  assert.deepEqual(result.latenciesMs, [200]);
});
