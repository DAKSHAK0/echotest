# EchoTest from the terminal

Use Node.js 22 or newer. All examples run from a source checkout with no package installation. For the short command, install that checkout locally in another Node project with `npm install --save-dev /absolute/path/to/echotest`. Then replace `node cli.mjs` with `npx --no-install echotest`. This uses your local version.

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
| 1 | One or more scenarios failed or errored, or comparison found regressions |
| 2 | Invalid configuration, bad input, file error or no comparable scenarios |

In CI run `node cli.mjs run suite.json --out report.json` and preserve its exit code. Use a fresh output directory for each job. A separate step can run `compare` to evaluate only regressions against an approved baseline. Restrict artifacts to trusted readers. Keep secrets out of workflows triggered by untrusted changes.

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

Use `--retries 1` to replay an entire failed or errored scenario once. The default is zero retries and the maximum is three. Results include attempt counts, previous attempt summaries and known cumulative cost. A passing retry can hide an intermittent defect. Review retries before shipping. Only retry against staging agents with side effects disabled.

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
