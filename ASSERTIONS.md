# Writing reliable scenarios

Start with a response you would accept and a misleading response you want to catch. A substring check for `$80` also matches `$800`. The following complete suite checks the amount and rejects an unapproved claim.

```json
[
  {
    "id": "visit-price",
    "name": "Standard visit price",
    "language": "English",
    "turns": ["How much does a standard visit cost?"],
    "include": [],
    "exclude": ["guaranteed"],
    "assertions": [
      { "type": "number", "prefix": "$", "value": 80 },
      { "type": "regex", "value": "\\bfree\\b", "negate": true }
    ],
    "limit": 1500
  }
]
```

Save this as `price.json`. Running `node cli.mjs run price.json --demo` should pass. Try changing 80 to 800 and inspect the failed numeric check.

## Check semantics

Each scenario requires a unique name, language label, 1–20 customer turns, `include` and `exclude` arrays, and a latency limit of 1–60000 ms per turn. Set a unique, stable `id` to compare a test across versions. Supply at least one phrase, assertion, AI reference or word error rate threshold. Every check must pass.

The original phrase fields use Unicode normalization and case-insensitive substring matching. All required phrases must appear in the final reply. Forbidden phrases must be absent from every agent message. To test a particular factual claim, use the more specific checks below. The `assertions` array accepts up to 20 rules and defaults to the final reply. Add `"negate": true` to reject a match.

| Rule | Example | Interpretation |
| --- | --- | --- |
| Exact | `{"type":"exact","value":"Confirmed."}` | Case-sensitive equality after trimming outer whitespace and normalizing Unicode |
| Regex | `{"type":"regex","value":"^Confirmed\\b"}` | Case-insensitive JavaScript expression in Unicode mode. Double backslashes in JSON. Omit surrounding slashes. |
| Number | `{"type":"number","prefix":"$","value":80,"tolerance":0.01}` | At least one dollar amount must appear and every dollar amount must fall within the absolute tolerance. Negating rejects any matching amount. |
| JSON | `{"type":"json","path":"bookings.0.status","value":"confirmed"}` | Parse the reply as JSON and check a dot-separated field against a string, number, boolean or null. Missing fields and malformed JSON fail even when negated. |
| Intent | `{"type":"intent","value":"confirmed","day":"Tuesday"}` | Look for a positive confirmation and reject conflicting days or negation. |
| Outcome | `{"type":"outcome","path":"booking.status","value":"confirmed"}` | Compare a field inside the response's separate `outcome` object with a scalar value. |
| Tool | `{"type":"tool","name":"reserve","arguments":{"day":"Tuesday"}}` | Require a named recorded call. The optional arguments object matches a subset of top-level keys using strict scalar equality. |

Regex patterns have a 256-character limit and run in an isolated worker with a one-second timeout. Hosts with strict content security policies must allow blob workers for these checks. Numbers use a decimal point and optional comma grouping in thousands. Omit the prefix to check all numbers. Use JSON fields for mixed quantities or when units matter.

### Conversation checks

Set an assertion's `scope` to `"final"`, `"any"`, `"all"`, or a 1-based turn number. Each check applies to the agent reply for the selected turn. Negation applies before combining replies. To forbid an action throughout a conversation, combine `"scope":"all"` with `"negate":true`.

```json
[
  {"type":"regex","scope":1,"value":"name"},
  {"type":"intent","value":"confirmed","day":"Tuesday","scope":"final"},
  {"type":"tool","name":"reserve","scope":"any","arguments":{"day":"Tuesday"}},
  {"type":"outcome","path":"booking.status","value":"confirmed"}
]
```

The last two checks require evidence from a trusted adapter. For example, the adapter could send this response on the final turn.

```json
{
  "reply":"Confirmed for Tuesday.",
  "toolCalls":[{"name":"reserve","arguments":{"day":"Tuesday","hour":10}}],
  "outcome":{"booking":{"status":"confirmed"}}
}
```

EchoTest inspects the evidence without executing tools. Have your adapter read a sandbox booking record when reporting an outcome. A model-generated tool call alone only demonstrates a request. Chat adapters support OpenAI-style `message.tool_calls` and stringified function arguments. Webhooks accept either `toolCalls` or `tool_calls`. Missing traces and missing outcome fields fail even when negated. Return an empty array to report that no calls occurred.

### Intent checks and AI judgment

The built-in intent names are `available`, `confirmed`, `closed`, `transfer` and `current-price`. These checks use wording rules for English and selected Hindi or Hinglish availability phrases. The optional `day` takes an English weekday. A closure can be a direct answer such as “We're closed” without repeating the weekday. Otherwise the day must appear, and any conflicting weekday fails the rule. Pair `current-price` with a numeric amount check. These heuristics can miss valid paraphrases or misunderstand qualified statements. Tune them against representative data.

For flexible answers, add a `reference` string containing the approved answer and explicitly configure the AI judge. It receives the last customer turn, final reply and reference. The default minimum similarity score is 0.8 and zero unsupported claims are required. Model judgments can vary. Keep deterministic checks for critical fields.

## Recorded speech

Provide a single turn with the expected transcript, an `audio` data URL and optionally `"maxWer": 0.15` for a maximum 15% word error rate. Audio webhooks receive an empty messages array and the clip. The expected transcript stays out of the agent request. Return a JSON object such as `{"reply":"Confirmed.","transcript":"Book Tuesday","costUsd":0.002}`. The transcript is required when the threshold is present. If you also enable the AI judge, the expected text is included in the separate judgment request.

## Retry and cost accounting

The default is one sample and zero retries. Use `repeat` from 1 to 100 for independent samples and `retries` from 0 to 3 to replay an entire conversation after a failure. Review the request budget first. The upper bound on agent requests is turns × repeat × (1 + retries).

- The default `retryOn: "transient"` covers network failures, timeouts, HTTP 408, 425, 429 and 5xx. Use `"all"` to retry failed checks and other errors too.
- Backoff starts at 250 ms and doubles, with up to 99 ms of jitter. A longer HTTP Retry-After takes precedence. Waits over 30 seconds end the sample without an immediate retry.
- When retries are enabled each turn receives an `Idempotency-Key` header. Replays reuse that turn's key. Each independent repeat uses fresh keys. Allow the header in CORS. Your adapter must implement deduplication. Only test sandbox actions that are safe to repeat.
- Each agent response has a 60-second timeout, a decoded JSON limit of 1 MiB, a reply limit of 20,000 characters and a transcript limit of 5,000 characters.

A sample that passes on retry is **Flaky**. A scenario is also Flaky if only some repeats succeed. If none succeed, an error takes precedence over a failed check. The result includes the first attempt's `firstStatus`, counts and summaries in `samples`, and earlier attempts in `priorAttempts`. It shows one representative transcript, prioritizing errors, failures and recoveries over clean passes.

`stats.firstPassRate` and `stats.passRate` are fractions before and after retries. The latter includes recoveries. `stats.flaky` counts individual recovered samples. Latency statistics use completed turns from all attempts, including retries. The engine uses nearest-rank percentiles and population standard deviation. Time metrics are omitted when no turn completed.

For measured or estimated agent costs, return a nonnegative `costUsd` per request or supply both prices per million tokens for chat endpoints returning `usage.prompt_tokens` and `usage.completion_tokens`. The scenario total sums known costs across turns and attempts. Missing costs and separate AI judge or generator charges are excluded. Treat the total as a lower bound when usage is incomplete.

### Explicit schedules

Use `{"type":"intent","value":"confirmed","day":"Tuesday","time":"10:00","date":"2027-01-05"}` to require all three parts. Include only fields the agent is expected to repeat. The time field is HH:mm and matches explicit 12-hour or 24-hour replies. Dates use YYYY-MM-DD. Contradictory times or dates fail. These checks do not resolve relative dates, user time zones, or appointment state. Use a verified outcome for those.
