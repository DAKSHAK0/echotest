# Branching scenarios and memory tests

## Follow the conversation

Open **Branching scenarios** and choose **Run locally**. The demo asks for a name, then confirms Maya's booking. Change the first expected phrase from `name` to `phone` and run again. The demo should follow the fallback and request a human instead.

Drag the grip on a card or use ↑ and ↓ to reorder it. The first card starts the conversation. Each step supplies a customer message, an expected phrase and two destinations. **Contains phrase** ignores case and treats punctuation literally. **Equals exactly** compares case-sensitive Unicode-normalized text after trimming surrounding whitespace.

- **Match** runs when the reply meets the condition. **Otherwise** handles a miss.
- **Following step** uses the current card order. A numbered destination stays linked to its card when you reorder it.
- **End** finishes the conversation. The final reply must match. A miss that leads to a fallback is allowed.
- Use 1–12 cards with unique IDs, reachable from the start and free of loops. Prompts allow 500 characters and phrases allow 120.

**Export JSON** saves the complete graph, including alternate routes. Import the file back in this editor. Drafts otherwise last until reload. The exported graph contains prompts and expected responses. Keep synthetic data in your examples.

**Add path to suite** converts the route you just ran into a repeatable, linear scenario. It includes turn-specific checks and negates conditions for intermediate fallback turns. This catches a changed response during replay. To explore new routes dynamically, run the graph again in the builder. **Save run** stores the observed transcript in history.

For a connected run, choose a webhook or chat agent in settings and reopen the builder. The agent receives the conversation up to each new customer turn. Only visited cards generate requests. Local runs use the scripted demo's responses and simulated latency.

## Check memory across seven fresh sessions

Open **Memory testing** and select **Run sandbox**. It uses an in-memory map and no network. Every run generates two independent test codes, a primary scope, a control scope and a new session ID for each request.

| Session | Expected behavior |
| --- | --- |
| 1 | Store a synthetic pickup code and reply SAVED |
| 2 | Recall the code in a new session |
| 3 | Reply UNKNOWN for a different user scope |
| 4 | Replace the primary scope's code and reply SAVED |
| 5 | Return the replacement only |
| 6 | Forget the primary scope's code and reply DELETED |
| 7 | Reply UNKNOWN in a fresh session |

To test your adapter, configure a stateful JSON webhook. The webhook receives one message at a time. A typical recall request looks like this.

```json
{
  "scopeId": "echotest-<random-run-id>-subject",
  "sessionId": "<random-session-id>",
  "messages": [
    {"role":"user","content":"What is my pickup code? Reply only with the code, or UNKNOWN if absent."}
  ]
}
```

Return a JSON object such as `{"reply":"UNKNOWN"}`. The harness checks trimmed, exact replies. It never includes earlier turns or expected answers in recall requests. Use the supplied scope to partition test records inside an authenticated staging tenant. A caller-provided scope cannot establish user identity. Do not point this test at production data.

Use short-lived test records and provide independent cleanup in your adapter. Closing the dialog stops pending requests and can interrupt the deletion step. The test measures what the agent recalls. Verify deletion from backing stores separately. A saved memory report is an observation of the seven sessions. Repeat the experiment through the memory dialog to generate fresh scopes.

Both connected tools may cost money and trigger real side effects. They make one request per visited step without automatic retries. Each request has a 60-second timeout and a 1 MiB JSON response limit.

## Verify locally

Run `node --test studio/builder.test.mjs` after installing the project's dependencies. Set `CHROMIUM_PATH` to your Chromium executable to include the interactive browser test. Agent requests in these tests use mocks.
