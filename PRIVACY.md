# Preparing a run report for sharing

Use synthetic customer data whenever possible. For an existing EchoTest JSON run, create a separate, minimized copy locally with Node.js 22 or newer.

```sh
node redaction.mjs private-run.json review-copy.json
node cli.mjs report review-copy.json --out review-copy.html
```

The first command refuses to overwrite an existing destination. It works offline, accepts version 2 and unversioned run reports, and leaves the input unchanged. In a browser bundle or Node module, import `redactReport` from `./redaction.mjs` and call it with the parsed run. The return value is a separate report with `redacted: true`.

## What changes

- Removes EchoTest audio attachments and common credential, contact, payment, configuration and recording fields. Scenarios with clips retain an `audioRemoved` marker.
- Replaces recognizable email addresses, phone-like numbers, common identifiers, dates, HTTP links, credential patterns and some explicit name introductions with placeholders. The scan includes transcripts, assertion labels, error messages, retries and repeated samples.
- Keeps result statuses, latency, costs, run timestamps and ordinary scenario IDs, including UUIDs. Masked scenario IDs are removed, and duplicate masked names receive numeric suffixes.

## Before releasing a copy

**Inspect the output.** Pattern matching can miss names, addresses, unusual phone formats, credentials, non-English phrases, unstructured account details, custom fields and identifying context. It can also mask innocent text. The output may still contain personal data. Manual review remains necessary.

Run quality gates and comparisons on the trusted originals. Different inputs can become identical once masked. Never treat the masked output as proof that a test was unchanged.

For CI, create the minimized file in a separate directory and upload only the specifically reviewed artifact. Keep raw reports, logs, JUnit output, screenshots, team data and free-form reviewer notes private. This command processes one run file and does not redact previously written artifacts, stored browser history, network requests or the service receiving prompts.

## Studio

Review imported conversations locally before any connected test. Masking can miss personal details and cannot remove voices from recordings. Audio, extracted scenarios, saved transcripts and hidden backups may be sensitive. Session prompts are sent to the configured chat endpoint after approval. Models may repeat them in replies. Trace exports include timings and optional usage metadata. Review imported provider traces for sensitive attributes. The call monitor requires per-call consent and a trusted bridge. See [monitoring](studio/TEAM.md) and [replay](studio/AI.md).
