# Changelog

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
