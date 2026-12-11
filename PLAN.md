# EchoTest project plan

## First release

Help a developer answer a specific question before changing a conversational agent. Does the new version still handle the same customer requests, follow the same wording constraints and respond within the agreed time?

| Milestone | Acceptance check | Implementation |
| --- | --- | --- |
| Reproducible demo | Eight scenarios produce two explainable failures without a key | Embedded suite and scripted agent |
| Test authoring | Edit, import and export reusable scenarios | Browser editor, JSON schema by example, shared validation |
| Real integration | Replay multi-turn conversations and one-turn recordings | Webhook, text chat adapter and local example server |
| Investigation | Identify the failing phrase or slow turn | Transcript, clip playback, measured timings and saved reports |
| Automation | A regression produces a failing command | Node CLI, offline tests and manual GitHub workflow |

## Architecture

The browser and CLI both use engine.mjs. Each scenario starts with an empty conversation. The evaluator appends a customer turn, requests a reply and records elapsed time. The next request includes previous replies. A result snapshots the scenario, transcript, timings, checks and status. The browser retains snapshots locally and the CLI emits JSON.

## Release checklist

1. Run npm ci, npm test and npm run build. Confirm that index.html is unchanged after a clean rebuild.
2. Compare the demo's 75% with the local webhook's expected 100%. Inspect both failures.
3. Check mobile navigation, scenario editing, search, filtering, saved history and JSON export.
4. Review committed samples and screenshots for private data. Keep real connection settings outside the repository.

## Future work

1. Compare two saved reports by stable scenario ID. Flag changed tests separately from new failures.
2. Add an audio adapter with reference transcripts, word error rate and a test corpus of consented recordings. Measure transcription separately from response quality.
3. Add streaming sessions with first-audio timing, interruption tracking and cancellation tests. Live telephony requires a separate provider integration.
4. Explore optional semantic scoring against a reviewed reference set. Keep the deterministic checks available offline.

The first release does not place calls, synthesize callers, simulate live interruptions or judge factual accuracy automatically.
