# Live monitoring and hosted evaluations

## Call monitor

The monitor starts in simulation mode with three synthetic conversations. Choose a call to inspect its transcript and response latency. The synthetic examples loop. Select **Request takeover** and confirm to see the acknowledgement. **Restart demo** clears the current session and resets the examples.

If a customer asks for a person, an adapter escalates a call, a response reaches 1.5 seconds, silence reaches five seconds or a negative tone is detected, the call list flags it for review. Choose the flagged call to see context and request a handoff. Sentiment is an adapter-provided label or a simple English and Hindi keyword hint. A keyword alone does not establish how a caller feels. The monitor never places a call or automatically requests a handoff.

### Connect an authorized stream

A supported deployment needs a provider bridge implementing the protocol below. The generic monitor does not connect directly to a carrier or record audio. Use a provider that supports consent state, authorized transcript delivery and an operator handoff API. Keep provider secrets on the bridge. For example, an operator can map approved contact center transcript events into messages and route each confirmed takeover through the contact center's own transfer workflow.

1. Serve the bridge over WSS, restrict allowed browser origins, authenticate operators with short-lived session tokens and authorize each call separately. Reject takeover requests without the appropriate operator permission.
2. Verify participant consent through your provider before emitting any call information. Stop sending transcripts immediately on withdrawal. Send an end message or a consent revocation to clear the conversation. Avoid names and phone numbers in labels.
3. In **Connect a monitoring adapter**, enter a trusted WebSocket URL and optional session token. Confirm you are authorized before connecting. No connection starts until you submit this form. Plain WS works only between a loopback dashboard and loopback bridge. The URL cannot contain credentials, a query or a fragment.
4. **Disconnect** or close the dialog to discard the in-memory transcripts. The browser keeps the latest 100 turns in each of up to 100 active calls. It never writes call data to the local suite or platform history. Provider retention is controlled separately.

Use a text WebSocket with one JSON object per frame. The browser sends a subscription when the connection opens, omitting the token if empty.

```json
{ "type": "subscribe", "version": 1, "token": "short-lived-session-token" }
```

The bridge sends events such as the following, one per line. Use a unique opaque ID per call, up to 80 letters, digits, underscores, periods, colons or hyphens. Start with explicit consent and increase the integer sequence number on each event. Send final transcript turns up to 2,000 characters with role customer, agent or human. Optional sentiment labels are positive, neutral and negative. Report silence and response time in milliseconds based on actual provider timestamps.

```jsonl
{"type":"start","id":"c-18","seq":0,"consent":true,"label":"Billing · 18"}
{"type":"turn","id":"c-18","seq":1,"role":"customer","text":"Could I talk to a person?","sentiment":"neutral"}
{"type":"turn","id":"c-18","seq":2,"role":"agent","text":"I can request a handoff.","latencyMs":490}
{"type":"metrics","id":"c-18","seq":3,"silenceMs":5500,"latencyMs":490}
{"type":"escalate","id":"c-18","seq":4,"reason":"Transfer requested"}
```

After the operator confirms takeover the browser sends a unique request ID.

```json
{
  "type": "takeover",
  "id": "c-18",
  "requestId": "3e4871fe-0ebf-4aa2-b0d5-1707f946a1ad"
}
```

The bridge must deduplicate request IDs and return the matching acknowledgement. Send accepted only after a human has joined. A declined request or missing acknowledgement after 15 seconds prompts manual verification. The browser never retries automatically.

```jsonl
{"type":"takeover_result","id":"c-18","seq":5,"requestId":"3e4871fe-0ebf-4aa2-b0d5-1707f946a1ad","accepted":true}
{"type":"end","id":"c-18","seq":6,"consent":false}
```

## Hosted workspace

Start the [self-hosted platform](../platform/README.md) with its database and worker. Open the dashboard on the API origin, by default http://127.0.0.1:3220/. For remote access, use HTTPS. Open **Hosted workspace** and sign in with your personal API token or an authorized OIDC bearer token. A separately hosted static copy cannot use this same-origin client. The client never retrieves credentials from an agent configuration.

- Viewers see job totals, the latest 100 jobs and can import completed reports. Imported reports include transcripts and stay in the current browser's history after sign-out.
- Runners and administrators can queue the current suite for 1–20 repetitions after confirming the number of customer turns. Use only approved test data and agents. The worker chooses the destination. The API accepts text suites up to 4 MiB. Use the local runner for audio or reference judging.
- Administrators can inspect the latest 100 audit records and delete non-running jobs after confirmation. Local copies survive remote deletion.
- Active queues refresh every ten seconds. If a submission fails ambiguously, refresh history before retrying. The same request retains its idempotency key while the dialog remains open until a successful submission. Closing or signing out clears the key and token.

Run `node --test studio/team.test.mjs` to exercise the contract. Set `CHROMIUM_PATH` to a Chromium executable for the browser test on machines without a system Chrome installation. Its fake HTTP service and intercepted WebSocket require no provider account.
