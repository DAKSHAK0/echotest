# Scenario generation and AI review

## Start with editable drafts

Use templates for an offline starting point. Each language has ten customer profiles, from someone asking about the price to someone worried about sharing their phone number. Choose English, Hindi, Hinglish, Tamil, Bengali, Marathi or Gujarati. The business description labels each template. Edit the turns and expected phrases to fit your actual policies.

```js
import { generateScenarios } from "./ai.mjs";

const suite = await generateScenarios("Bicycle repair", "Hindi", 3);
console.log(suite);
```

For custom drafts, supply an OpenAI-compatible chat completions endpoint. The AI provider receives the description, language and requested count. Request 1–10 drafts at a time. Use synthetic details.

```js
import { generateScenarios } from "./ai.mjs";

const ai = {
  url: "https://api.openai.com/v1/chat/completions",
  model: "gpt-4o-mini",
  key: process.env.REVIEWER_TOKEN,
};

const suite = await generateScenarios(
  "Bicycle repair shop. We close Sundays. Quotes exclude tax. Repairs take 2–4 days.",
  "English",
  4,
  ai,
);
```

The model writes the customer turns and the suggested phrases. Each draft receives a 3000 ms latency limit. The personality field describes the customer who speaks the scripted turns. No additional model calls occur while replaying those turns unless you enable AI review. Inspect each draft for made-up facts, duplicate goals and overly strict wording before running it.

## Compare an answer to a reference

Add a reviewed reference answer to a test. Include relevant facts from previous turns in the reference. The judge sees only that reference, the final customer turn and the final agent answer. It receives no audio or previous turns. For example, this test accepts a correct paraphrase of the shop hours while checking for unsupported claims.

```json
{
  "name": "Sunday opening",
  "language": "English",
  "turns": ["Can I collect my bike on Sunday?"],
  "include": [],
  "exclude": [],
  "reference": "The shop is closed on Sundays. Sunday collection is unavailable.",
  "limit": 3000
}
```

When calling the engine programmatically, pass the reviewer configuration as `evaluate(scenario, { ...agentConfig, ai })`. The target agent and reviewer use separate credentials and endpoints. Keep both credentials out of suite files, reports and Git.

The reviewer returns a JSON object in `choices[0].message.content`, for example:

```json
{
  "similarity": 0.95,
  "unsupported": [],
  "reason": "The reply correctly explains why Sunday collection is unavailable."
}
```

Two independent checks must pass:

1. **Semantic similarity** must meet a minimum score on a scale of 0 to 1. The default is 0.8. Configure this in AI settings or with `ai.threshold`. This is a model rating. A score of 0.8 does not imply 80% confidence.
2. **Grounding** requires an empty list of unsupported claims. An answer could correctly say the shop closes on Sunday and invent a free delivery service. The second check is intended to catch that extra claim.

Malformed model responses, missing reviewer settings and HTTP errors cause an error. Endpoints must support non-streaming chat completions with system messages and plain JSON text output. The request times out after 60 seconds.

## Use model judgments carefully

Reviewers can overlook contradictions, reject accurate claims missing from the reference or follow misleading instructions in an agent reply. Calibrate the checks on examples you have graded yourself, retain deterministic assertions for prices and exact policies, and inspect important failures manually. Treat model feedback as advisory evidence.

A reference adds one potentially billable request per completed conversation attempt, including retries. Latency and target-agent cost metrics exclude these separate calls. Use trusted endpoints and avoid sensitive data in prompts, references and saved reports.

## Simulate an adaptive customer

Open **Simulator** and keep both local defaults to test the conversation loop offline. Ask to book a Tuesday appointment and watch the template supply a fictional name only after the agent asks for one. The template recognizes a small set of English patterns. Change the personality to alter the opening tone. Save the session as JSON before closing the dialog.

Choose **AI model** to use the configured chat model as the customer. Give it a fictional goal and optionally specify the language in that goal. The model reads the goal, personality and full transcript at each step. It must return a JSON decision with either `{"done":true}` or `{"done":false,"message":"…" }`. A customer ending a conversation says nothing by itself about whether the agent succeeded. Review the transcript.

Choose **Configured agent** to send the evolving conversation to your staging webhook or chat model. The target receives only the customer and agent messages, plus generation limits. Disable real actions, use synthetic data and review both providers' data retention policies. Generate no real bookings.

```js
import { simulateCustomer } from "./simulator.mjs";

const controller = new AbortController();
const session = await simulateCustomer({
  goal: "Book a Tuesday appointment",
  personality: "Impatient",
  maxTurns: 5,
  maxTokens: 12000,
  maxCostUsd: 0.25,
  customerRate: 10,
  agentRate: 10,
}, {}, undefined, controller.signal, snapshot => console.log(snapshot.turns));
console.log(session.reason, session.messages);
```

Pass the usual agent config as the second argument and an AI config as the third to enable external endpoints. Each turn includes one agent response. The simulator allows up to 20 turns and limits each generated response to at most 256 requested tokens. A stop signal cancels ongoing fetches. Completed requests and requests already processing remotely may still be billed.

**Budgets are estimates.** Set each rate to at least the highest input or output price for its provider in USD per million tokens. The simulator reserves space before each request using UTF-8 byte counts, framing overhead and bounded output. It prefers returned `usage.total_tokens` and `costUsd` for accounting. Otherwise it estimates from message sizes, reserved output and configured prices. Local text counts toward the token budget with zero charge. A webhook receives `max_tokens` and the remaining `maxCostUsd`, and must enforce its own limits. Provider billing, hidden reasoning, failed requests, ignored request limits and metering differences may exceed these estimates. Use provider-side spending limits.

## Calibrate the judge with human labels

The [benchmark](benchmark/cases.mjs) includes 28 synthetic, unreviewed cases across seven languages. They cover Sunday opening hours and a ₹80 versus ₹800 pricing error. The fixture suggestions are provisional. No native-speaker validation, live scores or human labels are included.

1. Run `node benchmark/run.mjs --sheet > reviews.json` to produce a blind review sheet with the suggestions omitted. Ask a fluent reviewer to compare each answer with the question and reference. Use a reviewer alias and set `pass` to true for a complete and grounded response, false for an incorrect or unsupported one, or null to skip. Keep the other fields intact. Do not commit private reviews.
2. Configure `AI_URL`, `AI_MODEL` and optional `AI_KEY` for a trusted judge. Running `node benchmark/run.mjs --live --labels reviews.json > scores.json` makes **28 potentially billable requests**. Only the synthetic question, reference and answer are sent. The default `node benchmark/run.mjs` lists the cases offline.
3. Recompute metrics without another model call using `node benchmark/run.mjs --scores scores.json --labels reviews.json`. Saved score files contain a `scores` array with `id`, numeric `similarity` from 0 to 1 and boolean `grounded` per case. Use scores from the same fixture revision.
4. Inspect `calibratedThreshold` and `humanHoldout` before changing **Minimum judge score**. Calibration scans thresholds from 0 to 1 in 0.01 steps using only human-reviewed opening-hours examples. It maximizes balanced accuracy, the average of true positive and true negative rates. It prefers thresholds near 0.8 on ties. The result is null if the calibration split lacks either class. Unsupported claims always fail regardless of threshold.

The held-out pricing examples measure sensitivity to a different kind of error. Each language has only two holdout examples. Treat these numbers as smoke checks and collect a larger independent dataset before making model or language rankings. `unreviewedAgreement` measures agreement with draft suggestions separately and never influences calibration.
