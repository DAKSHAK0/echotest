# EchoTest

[![Checks](https://github.com/DAKSHAK0/echotest/actions/workflows/ci.yml/badge.svg)](https://github.com/DAKSHAK0/echotest/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/DAKSHAK0/echotest)](https://github.com/DAKSHAK0/echotest/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-008779)](LICENSE)

**[Open the public demo](https://echotest-agents.darth-vaddeerrr.chatgpt.site)** · [Get the latest release](https://github.com/DAKSHAK0/echotest/releases/latest) · [CLI guide](CLI.md)

Test a conversation before and after an agent change. See which replies broke a rule, which fixes held up and how long each turn took. The browser app and Node.js CLI use the same evaluator.

![EchoTest dashboard, refund failure, corrected example, comparison, voice lab and generator](walkthrough.gif)

## See a regression in under a minute

1. Open the demo or download `index.html` from a release. Run the eight sample tests without an account, token or installation.
2. Open **Duplicate charge refund** to see the unsupported promise. **Reschedule a visit** misses its deadline. The scripted demo should score 75%. Demo timing is simulated.
3. Choose **Scenarios → Edit Pricing inquiry**. Its numeric rule accepts $80.00 and rejects $800. Use **Generate** to draft more scenarios from templates in English, Hindi, Hinglish, Tamil, Bengali, Marathi or Gujarati.
4. Open **Compare runs** to view latency, cost, outcomes and transcripts. Download HTML or print to PDF.

### Try a second agent

Download the repository and run `node example.mjs` with Node.js 22 or newer. Open http://127.0.0.1:3210/ on the same machine. This also works when browsers restrict local files.

Select **Demo agent → JSON webhook**. Name it **Local example**, enter `http://127.0.0.1:3210/agent`, save and run. This local scripted example uses HTTP timing and handles the original text suite. On a typical machine expect eight passes. Select **Compare runs** to see the two fixes. Compare speed only between measured runs.

## Use the CLI

With Node.js 22+, use a source checkout or install the package from GitHub Releases. The dashboard is self-contained. The CLI uses the yaml package for YAML files.

```sh
npm install --save-dev https://github.com/DAKSHAK0/echotest/releases/download/v3.0.0/echotest-3.0.0.tgz
npx echotest init sample.json
npx echotest run sample.json --demo --out baseline.json
```

The demo saves `baseline.json` and intentionally exits with status 1 (six of eight scenarios pass). If you run this in a fail-fast shell or CI step, handle that expected exit before continuing.

For a clean source checkout, run `npm ci` and replace `npx echotest` with `node cli.mjs`. In a second terminal at the repository root, start the local example with `node example.mjs`. Then run this comparison in Bash:

```sh
AGENT_URL=http://127.0.0.1:3210/agent npx echotest run sample.json --name Local --out candidate.json
npx echotest compare baseline.json candidate.json
npx echotest report candidate.json --baseline baseline.json --out comparison.html
```

Expect eight comparable scenarios and two fixes. Use the comparison for outcomes, not speed: the baseline timing is simulated and the local webhook timing is measured. Use fresh filenames. The [CLI guide](CLI.md) includes OpenAI, compatible providers, AI generation, retry limits, cost rates, example suites and CI exit codes.

## Studio in 3.0

Choose **Studio → Synthetic customers → Run demo cohort** for a first experiment. The default budget stops after at most 25 turns. Group the results by language or goal. Change the seed for a different sample. Demo replies and timing are scripted.

| Goal | Where to start |
| --- | --- |
| Turn production examples into tests | [Mask, review, replay and extract cases](studio/AI.md) or test a suggested prompt edit on staging |
| Design a conversation | [Branch on responses and test cross-session memory](studio/BUILDER.md) |
| Broaden coverage | [24 industry examples and reproducible customer profiles](studio/COHORTS.md) |
| Test speech | [Mix audio and check Indian language cases](studio/VOICE.md) |
| Compare alternatives | [Rank models, project spend and inspect OpenTelemetry traces](studio/ANALYSIS.md) |
| Run as a team | [Monitor a consented stream or use the hosted queue](studio/TEAM.md) |
| Automate | [Local MCP tools](integrations/mcp/README.md) and [GitHub App for PR summaries](integrations/github-app/README.md) |

Use staging endpoints with real actions disabled. Connected testing can incur charges. The public demo has no shared database, hosted credentials or call provider. Use the source archive for the optional Docker service.

## Quality gates

The retry policy targets temporary transport errors by default. A recovered failure or inconsistent repetition is **Flaky**. Use **Quality gate** to see exactly which deployment rules failed. A comparison now rejects missing or changed baseline coverage by default. Without a baseline, only absolute thresholds apply.

```sh
npx echotest run sample.json --repeat 3 --out repeated.json --junit results.xml
npx echotest gate repeated.json --baseline candidate.json
```

Use a sandbox endpoint. The commands above assume AGENT_URL is exported. Repetitions can repeat real actions and incur charges.

| More tools | Purpose |
| --- | --- |
| [Rules and outcomes](ASSERTIONS.md) | Validate dates, times, intent, structured actions and tool calls |
| [Simulator and benchmark](AI.md) | Try adaptive conversations and calibrate a judge against independently reviewed labels |
| [Data handling](PRIVACY.md) | Export masked JSON and understand what remains sensitive |
| [Self-hosted API](platform/README.md) · [Python](python/README.md) | Queue text evaluations with PostgreSQL, isolated workspaces and encrypted payloads |
| [CI integrations](integrations/ci/README.md) | GitHub summaries, scheduled checks, GitLab JUnit and opt-in notifications |
| [VS Code](integrations/vscode/README.md) | Run local commands from a trusted checkout |

## Choose the right test

| Goal | Where to start |
| --- | --- |
| Check phrasing, exact answers, regex, amounts or structured JSON | [Assertions](ASSERTIONS.md) and [sample suite](suite.json) |
| Draft customer personas, compare meaning or flag unsupported claims against a reference | [Optional AI generator and judge](AI.md) |
| Measure speech recognition errors, interruptions, silence, noise and first audio | [Voice lab and streaming protocol](VOICE.md) |
| Compare versions, import JSON, inspect latency and export reports | [Reports](REPORTS.md) |
| Share snapshots and discuss runs on a private server | [Team workspace](TEAM.md) |

### Connect a staging endpoint

For a text webhook EchoTest posts the conversation so far as `{"messages":[{"role":"user","content":"Are you open?"}]}`. Return `{"reply":"We open at 9."}`. Every scenario starts fresh. A single-turn recorded clip instead sends `{"messages":[],"audio":"data:audio/wav;base64,…"}` to keep the reference transcript hidden. Return a `transcript` alongside `reply` for word error checks. The browser editor accepts percentages, while JSON uses ratios.

Chat mode sends `{model, messages}` to a full non-streaming chat completions URL. Configure business instructions on the agent or adapter. Use HTTPS or local HTTP. Browser requests need CORS support. Use the CLI when CORS blocks access. Each retry repeats the full conversation and can repeat charges or actions. Keep live booking, payment and messaging tools disabled.

The voice lab uses local echo by default. For provider sessions, use the local SDK server described in [Voice lab](VOICE.md) or connect a custom WebSocket adapter. A phone carrier connection is outside the project. AI scoring depends on the quality of the reference and model. Inspect failures manually. Costs include only available agent pricing and can exclude judge, speech and generation fees.

## Architecture

```mermaid
flowchart LR
  Dashboard --> Engine
  CLI --> Engine
  Engine --> Demo
  Engine --> Webhook
  Engine --> Chat
  Engine --> Checks
  Checks --> Judge[Optional AI judge]
  Engine --> Reports
  Dashboard --> IndexedDB
  Dashboard --> Voice[Voice lab]
  Voice --> Streaming[WebSocket adapter]
  Dashboard --> Team[Optional team server]
```

## Privacy and maintenance

Use synthetic samples. Agent and AI settings are session-only. IndexedDB holds the suite and up to 100 runs in this browser. To remove all saved test data, clear history, restore samples and delete suite backups in Manage backups. Up to five prior versions can contain recordings. Team sharing, exports and CI artifacts can include raw replies or audio. Use the CLI or a trusted local copy for private work. See [Security](SECURITY.md).

`npm ci`, `npm test` and `npm run build` install development tools, test the project and regenerate the portable dashboard. Commit the generated HTML with browser changes. The manual **Evaluate agent** workflow uses repository secrets `AGENT_URL`, optional `AGENT_KEY` and optional `AGENT_MODEL`. Run on a trusted branch with public-safe fixtures only. CI artifacts can be readable by others.

[Contributing](CONTRIBUTING.md) · [Roadmap](PLAN.md) · [Changelog](CHANGELOG.md) · [MIT](LICENSE). Lucide and Inter licenses are embedded in the HTML.
