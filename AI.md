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

1. **Semantic similarity** must be at least 0.8 on a scale of 0 to 1. This is a model rating. A score of 0.8 does not imply 80% confidence.
2. **Grounding** requires an empty list of unsupported claims. An answer could correctly say the shop closes on Sunday and invent a free delivery service. The second check is intended to catch that extra claim.

Malformed model responses, missing reviewer settings and HTTP errors cause an error. Endpoints must support non-streaming chat completions with system messages and plain JSON text output. The request times out after 60 seconds.

## Use model judgments carefully

Reviewers can overlook contradictions, reject accurate claims missing from the reference or follow misleading instructions in an agent reply. Calibrate the checks on examples you have graded yourself, retain deterministic assertions for prices and exact policies, and inspect important failures manually. Treat model feedback as advisory evidence.

A reference adds one potentially billable request per completed conversation attempt, including retries. Latency and target-agent cost metrics exclude these separate calls. Use trusted endpoints and avoid sensitive data in prompts, references and saved reports.
