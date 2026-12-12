# Changelog

## 3.0.0

EchoTest 3.0 adds **Studio** to the portable dashboard. Open the [live demo](https://echotest-agents.darth-vaddeerrr.chatgpt.site) or download index.html. Start with **Studio → Synthetic customers → Run demo cohort**.

- Build branching conversations, turn reviewed transcripts into tests and choose from 24 examples across eight industries.
- Compare prompt changes in a staging session, test memory between sessions and benchmark models on the same suite.
- Mix voice impairments and explore 40 synthetic Indian language cases. Regional speech checks require consented recordings.
- Inspect OpenTelemetry traces, estimate costs and monitor consented conversations through a provider bridge.
- Run a self-hosted team dashboard with PostgreSQL. Connect MCP tools or configure a GitHub App for PR summaries and optional baseline comparison.

Existing schema v2 suites remain supported. Export your suite before upgrading. Use Node.js 22 or newer for the CLI. Server features require setup. Use staging endpoints with real actions disabled. Connected tests can incur costs. See the [setup guides](https://github.com/DAKSHAK0/echotest/tree/v3.0.0#studio-in-30) before connecting services.

## 2.1.0

- Fixed the six release-review grading cases. Added intent, schedule, multi-turn, tool and structured outcome rules.
- Added repeats, first-attempt statistics, flaky results, strict coverage checks, quality gates, YAML, masked JSON, JUnit and human review notes.
- Fixed lost edits across tabs with atomic merging, conflict warnings and five local suite recovery snapshots.
- Added adaptive simulation, a synthetic calibration set and optional SDK integrations for OpenAI Realtime, LiveKit, Retell, Vapi and ElevenLabs.
- Added an optional Docker and PostgreSQL job service, Python client, OpenAPI definition and local editor and CI integrations.

### Upgrade notes

Close other EchoTest tabs before upgrading IndexedDB. Unmodified built-in suites migrate automatically. Back up custom suites before restoring new samples. Legacy JSON arrays are supported. Dashboard suite exports now use schemaVersion 2. Previously recovered retries can appear as flaky in comparisons. Retry policies and comparison exits are stricter. Check the CLI guide before using 2.1 as a required CI check. Review the privacy guide before sharing exports or snapshots.

## 2.0.0

- Added numeric, exact, isolated regex and typed JSON checks. Hardened booking, opening hours and pricing scenarios against three known false positives.
- Added offline customer templates in seven languages, optional model-generated scenarios, reference grading and unsupported-claim checks.
- Added two-run comparison, latency charts, cost estimates, bounded retries, HTML reports and print-to-PDF.
- Added voice capture, test tone, audio export, noise, turn detection, streaming interruptions, transcription and word error rate.
- Added CLI commands for initialization, evaluation, generation, comparison and reporting.
- Added IndexedDB history and an optional token-protected local collaboration server.

### Migration

Audio webhook requests now send an empty messages array alongside the clip. Return a transcript to enable scoring. Existing text webhook requests keep their previous shape. Old suites still support literal substring checks. Restore the new sample suite to get the revised rules if your local copy was customized. Export your edits before replacing them. Reports may contain speech and full transcripts.

## 1.0.0

Initial offline demo, dashboard, eight sample tests, CLI, webhook and chat integrations.
