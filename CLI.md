# EchoTest from the terminal

Use Node.js 22 or newer. Run `npm ci` in the source checkout for YAML support. JSON and the built-in demo work without installed packages. For the short command, install that checkout locally in another Node project with `npm install --save-dev /absolute/path/to/echotest`. Then replace `node cli.mjs` with `npx --no-install echotest`. This uses your local version.

## First run

```sh
node cli.mjs --help
node cli.mjs init sample.json
node cli.mjs run sample.json --demo --out baseline.json
node cli.mjs report baseline.json --out baseline.html
```

Open the HTML file in your browser. Print it and choose **Save as PDF** to share a static copy. The demo is offline and intentionally exits with code 1 because it contains two failing scenarios. Run the commands individually if your shell stops on errors.

Without a filename, `init` creates `suite.json` and `run` reads it in the current directory. The old forms `node cli.mjs suite.json` and `node cli.mjs --demo` still work. Other commands print JSON or HTML to standard output unless you use `--out`. Output files must be new. Keep reports outside version control as they can include full conversations and audio.

## Compare two versions

Start the supplied text-only webhook using `node example.mjs`. In a second Bash terminal at the repo root run these commands.

```sh
unset AGENT_MODEL AGENT_KEY
export AGENT_URL=http://127.0.0.1:3210/agent
node cli.mjs run sample.json --name "Local example" --out candidate.json
node cli.mjs compare baseline.json candidate.json
node cli.mjs report candidate.json --baseline baseline.json --out compare.html
```

Expect two fixes on a typical machine. The baseline uses simulated times, so ignore its speed comparison. For a real regression test, run the same suite against two staging builds, setting `AGENT_URL` and `--name` for each. Keep scenario IDs stable. Added, removed and edited scenarios appear separately. A regression occurs when an unchanged passing test becomes a failure or error.

| Code | Meaning |
| --- | --- |
| 0 | Run passed, comparison found no regressions, or requested file generated |
| 1 | Quality gate failed, including insufficient comparison coverage |
| 2 | Invalid configuration, bad input or file error |

In CI run `node cli.mjs run suite.json --out report.json` and preserve its exit code. Use a fresh output directory for each job. A separate step can run `compare` to check regressions, stability and coverage against an approved baseline. Restrict artifacts to trusted readers. Keep secrets out of workflows triggered by untrusted changes.

## Connect a chat model

Set the full chat completions URL as `AGENT_URL`, a model ID as `AGENT_MODEL` and, if needed, inject a bearer token as `AGENT_KEY`. Use your provider's current model IDs. The following Bash examples use variables supplied by your shell or secret manager. Run one provider at a time. Requests can cost money.

**OpenAI**

```sh
AGENT_URL=https://api.openai.com/v1/chat/completions \
AGENT_MODEL="${OPENAI_MODEL:?Set OPENAI_MODEL}" AGENT_KEY="${OPENAI_API_KEY:?Set OPENAI_API_KEY}" \
node cli.mjs run examples/chat.json --out openai.json
```

**Gemini through its OpenAI-compatible API**

```sh
AGENT_URL=https://generativelanguage.googleapis.com/v1beta/openai/chat/completions \
AGENT_MODEL="${GEMINI_MODEL:?Set GEMINI_MODEL}" AGENT_KEY="${GEMINI_API_KEY:?Set GEMINI_API_KEY}" \
node cli.mjs run examples/chat.json --out gemini.json
```

**Ollama on your machine**

```sh
AGENT_URL=http://127.0.0.1:11434/v1/chat/completions AGENT_KEY='' \
AGENT_MODEL="${OLLAMA_MODEL:?Set OLLAMA_MODEL to an installed model}" \
node cli.mjs run examples/chat.json --out local.json
```

Use `--input-price 1 --output-price 2` for an illustrative rate of $1 per million input tokens and $2 per million output tokens. Replace both rates with your own. Estimates depend on the provider returning usage. Webhooks may supply `costUsd` directly. Missing cost data is unknown. Prices exclude separate judge and generation calls.

## Repeats and retries

Use `--repeat 5` to run each scenario five times regardless of the outcome. Choose 1–100 repeats. Use `--retries 1` to replay a scenario after transient errors such as a timeout or HTTP 503. The default is zero retries and the maximum is three per repeat. `--retry-on all` also retries failed checks. These options multiply traffic and may replay external actions. Only use trusted staging agents with side effects disabled.

A recovery after retry or a mix of passing and failing repeats produces **Flaky**. Watch `samples`, `priorAttempts`, `firstStatus` and `stats` to distinguish the initial outcome from a later recovery. Costs include known charges across retries and repeats.

## Deployment gates

Try a passing offline example from the repository root. Use a fresh output directory or new output filenames for each invocation.

```sh
node cli.mjs run --demo --config examples/policy.yaml --out release.json --junit release.xml
node cli.mjs gate release.json --max-p95-ms 500
node cli.mjs compare release.json release.json --strict
```

The config below works as YAML. A JSON object with the same keys is equivalent. Use an explicit `--config` path and keep secrets in environment variables. Paths resolve from the working directory. A positional suite overrides the config's `suite`. Suites may be plain arrays or `{ "schemaVersion": 2, "scenarios": [...] }`. See [smoke.yaml](examples/smoke.yaml).

```yaml
schemaVersion: 2
suite: examples/smoke.yaml
repeat: 3
retries: 1
retry_on: transient
quality_gate:
  minimum_pass_rate: 95
  minimum_coverage: 100
  maximum_regressions: 0
  maximum_flaky_tests: 0
  maximum_p95_latency_ms: 1500
  maximum_error_rate: 2
  fail_on_removed_tests: true
```

- `run` evaluates a suite and embeds the decision in the version 2 JSON report. Without a config it requires a 100% pass rate. With a config the defaults shown above apply. Add `--baseline approved.json` for coverage and regression checks.
- `gate run.json` recomputes the decision offline using those defaults. Use `--baseline approved.json` to include comparison checks. The CLI reads legacy unversioned reports too.
- Bare `compare approved.json candidate.json` protects coverage and rejects regressions and flaky tests. Use `--strict` or `--config` to check absolute performance as well. The gate always fails if no unchanged scenarios overlap. Added scenarios leave coverage intact.
- Override thresholds with `--min-pass-rate`, `--min-coverage`, `--max-regressions`, `--max-flaky-tests`, `--max-p95-ms` and `--max-error-rate`. Rates use 0–100. `--reject-flaky` sets the flaky allowance to zero. `--strict` enforces full baseline coverage, zero regressions, zero flaky tests and no removals even when config is more permissive.
- Pass rate counts stable passes divided by all scenarios. Error rate counts scenarios with an error among their final sample outcomes. Latency p95 uses the nearest rank across measured turns including retries. Missing latency data fails the check. Coverage divides unchanged matched scenarios by the baseline count. To permit a removal, lower the coverage threshold and disable `fail_on_removed_tests`.
- `--junit results.xml` writes XML alongside normal output for `run`, `compare` or `gate`. It includes a case per scenario and an extra failure for a rejected gate. Individual failures remain visible even under a permissive policy. Names are included, while raw conversation text and credentials are omitted.

## Generate customer scenarios and judge replies

```sh
node cli.mjs generate "Dental clinic" --language Hindi --count 3 --out draft.json
```

The default uses local templates in English, Hindi, Hinglish, Tamil, Bengali, Marathi or Gujarati. Choose 1–10 scenarios. Inspect each generated draft and edit the assertions before running it.

For model generation and reference checks, set a separate OpenAI-compatible chat endpoint with `AI_URL`, `AI_MODEL` and optionally `AI_KEY`. EchoTest uses this separate configuration only with `--ai`. The generation request includes your description. A reference check shares the final customer message, answer and reference with the judge.

```sh
export AI_URL=https://api.openai.com/v1/chat/completions
export AI_MODEL="${OPENAI_MODEL:?Set OPENAI_MODEL}"
export AI_KEY="${OPENAI_API_KEY:?Set OPENAI_API_KEY}"
node cli.mjs generate "Synthetic bookstore support" --ai --count 4 --out generated.json
# Supply the target agent separately. Here the same provider serves both roles.
AGENT_URL="$AI_URL" AGENT_MODEL="$AI_MODEL" AGENT_KEY="$AI_KEY" \
node cli.mjs run examples/reference.json --ai --out judged.json
```

An independent judge can help reduce bias. Check the judge's reasoning against human-reviewed examples before relying on the scores. See [AI.md](AI.md) and [ASSERTIONS.md](ASSERTIONS.md).
