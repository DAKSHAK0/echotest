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

The original phrase fields use Unicode normalization and case-insensitive substring matching. All required phrases must appear in the final reply. Forbidden phrases must be absent from every agent message. To test a particular factual claim, use the more specific checks below. The `assertions` array accepts up to 20 rules for the final reply. Add `"negate": true` to reject a match.

| Rule | Example | Interpretation |
| --- | --- | --- |
| Exact | `{"type":"exact","value":"Confirmed."}` | Case-sensitive equality after trimming outer whitespace and normalizing Unicode |
| Regex | `{"type":"regex","value":"^Confirmed\\b"}` | Case-insensitive JavaScript expression in Unicode mode. Double backslashes in JSON. Omit surrounding slashes. |
| Number | `{"type":"number","prefix":"$","value":80,"tolerance":0.01}` | At least one dollar amount must appear and every dollar amount must fall within the absolute tolerance. Negating rejects any matching amount. |
| JSON | `{"type":"json","path":"bookings.0.status","value":"confirmed"}` | Parse the reply as JSON and check a dot-separated field against a string, number, boolean or null. Missing fields and malformed JSON fail even when negated. |

Regex patterns have a 256-character limit and run in an isolated worker with a one-second timeout. Hosts with strict content security policies must allow blob workers for these checks. Numbers use a decimal point and optional comma grouping in thousands. Omit the prefix to check all numbers. Use JSON fields for mixed quantities or when units matter.

The sample booking and Sunday hours scenarios constrain acceptable wording. They reject several known misleading replies but can also reject valid paraphrases. Review the patterns for your business. For flexible answers, add a `reference` string containing the approved answer and explicitly configure the AI judge. It receives the last customer turn, final reply and reference. A similarity score of at least 0.8 and zero unsupported claims are required. Model judgments can vary. Keep deterministic checks for critical fields.

## Recorded speech

Provide a single turn with the expected transcript, an `audio` data URL and optionally `"maxWer": 0.15` for a maximum 15% word error rate. Audio webhooks receive an empty messages array and the clip. The expected transcript stays out of the agent request. Return a JSON object such as `{"reply":"Confirmed.","transcript":"Book Tuesday","costUsd":0.002}`. The transcript is required when the threshold is present. If you also enable the AI judge, the expected text is included in the separate judgment request.

## Retry and cost accounting

By default each scenario runs once. Enable up to three retries only for agents whose actions are safe to repeat. Failures and errors replay the whole conversation. The final attempt determines status. Earlier statuses, timings and known costs appear under `priorAttempts`.

For measured or estimated agent costs, return a nonnegative `costUsd` per request or supply both prices per million tokens for chat endpoints returning `usage.prompt_tokens` and `usage.completion_tokens`. The scenario total sums known costs across turns and attempts. Missing costs and separate AI judge or generator charges are excluded. Treat the total as a lower bound when usage is incomplete.
