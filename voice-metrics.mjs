// Summaries contain timing data only. No audio, transcripts, endpoint or tokens.
export function voiceMetrics(mode, clock = () => performance.now()) {
  const start = clock();
  const sdk = !["local", "remote"].includes(mode);
  let prevFrame = null,
    quietMs = 0,
    longest = 0,
    totalMs = 0,
    currentQuiet = 0;
  let spoken = 0,
    manual = 0,
    micGaps = 0,
    playbackGaps = 0,
    reconnects = 0,
    gapMs = 0;
  const latency = [];
  const issues = [];
  function record(type, durationMs) {
    if (issues.length < 500)
      issues.push({
        type,
        atMs: Math.round(clock() - start),
        ...(durationMs == null ? {} : { durationMs: Math.round(durationMs) }),
      });
  }
  let user = false,
    agent = false,
    lastEnd = null,
    userEvents = false,
    started = null,
    previous = null;
  const interval = (quiet, ms) => {
    totalMs += ms;
    if (quiet) {
      quietMs += ms;
      currentQuiet += ms;
      longest = Math.max(longest, currentQuiet);
    } else currentQuiet = 0;
  };
  return {
    frame(ms, quiet) {
      const now = clock();
      if (prevFrame !== null && now - prevFrame - ms > 150) {
        micGaps++;
        record("capture-gap", now - prevFrame - ms);
        gapMs += now - prevFrame - ms;
      }
      prevFrame = now;
      interval(quiet, ms);
    },
    gap(ms) {
      if (ms > 120) {
        playbackGaps++;
        record("playback-gap", ms);
        gapMs += ms;
      }
    },
    first(ms) {
      latency.push(Math.round(ms));
    },
    interrupt(kind) {
      record(kind === "speech" ? "speech-interruption" : "manual-interruption");
      if (kind === "speech") spoken++;
      else manual++;
    },
    event(type, value) {
      const now = clock();
      if (type === "live") {
        started ??= now;
        previous ??= now;
      }
      if (type === "dropout") {
        record("network-warning");
        reconnects++;
      }
      if (type === "user" && user !== value) {
        userEvents = true;
        if (previous !== null) interval(!user, now - previous);
        previous = now;
        if (value && agent) {
          spoken++;
          record("speech-overlap");
        }
        lastEnd = value ? null : now;
        user = value;
      }
      if (type === "agent" && agent !== value) {
        if (value && lastEnd !== null) {
          latency.push(Math.round(now - lastEnd));
          lastEnd = null;
        }
        agent = value;
      }
    },
    summary() {
      const now = clock();
      const extra = sdk && userEvents && previous !== null ? now - previous : 0;
      const duration = totalMs + extra;
      const silent = quietMs + (user ? 0 : extra);
      const sorted = [...latency].sort((a, b) => a - b);
      return {
        mode,
        elapsedMs: Math.round(now - start),
        liveMs: started === null ? null : Math.round(now - started),
        silencePct: duration
          ? Math.round((silent / duration) * 1000) / 10
          : null,
        longestSilenceMs: duration
          ? Math.round(Math.max(longest, currentQuiet + (user ? 0 : extra)))
          : null,
        speechInterruptions: sdk && !userEvents ? null : spoken,
        manualInterruptions: sdk ? null : manual,
        captureGaps: sdk ? null : micGaps,
        playbackGaps: sdk ? null : playbackGaps,
        estimatedGapMs: sdk ? null : Math.round(gapMs),
        connectionWarnings: ["openai", "livekit", "vapi"].includes(mode)
          ? reconnects
          : null,
        issues: [...issues],
        latencyBasis: sdk
          ? "user speech end to agent speech start"
          : "commit to first audio frame",
        latenciesMs: [...latency],
        p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null,
      };
    },
  };
}
