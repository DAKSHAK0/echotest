# EchoTest MCP server

Node.js 22+ runs the stdio server from a local EchoTest checkout. It uses newline-delimited JSON-RPC. Add a server entry to your MCP client, replacing the path with an absolute path on your machine.

```json
{
  "mcpServers": {
    "echotest": {
      "command": "node",
      "args": ["/absolute/path/to/echotest/integrations/mcp/server.mjs"]
    }
  }
}
```

Restart the client and ask it to run the demo, inspect failures and suggest prompt changes. No agent endpoint or account is required.

| Tool | Arguments | Result |
| --- | --- | --- |
| `run_suite` | `{"target":"demo"}` or `{"target":"staging"}` | Run report and gate decision |
| `compare_runs` | `baseline` and `candidate` report objects | Coverage, status transitions, metrics and regressions |
| `generate_scenarios` | `{"description":"Dental clinic","language":"Hindi","count":3}` | Editable version 2 suite using local templates |
| `suggest_prompt_fixes` | `run` report object | Local suggestions by zero-based scenario index |

The generator supports English, Hindi, Hinglish, Tamil, Bengali, Marathi and Gujarati with one to ten cases per call. Generation and suggestions use deterministic rules. Review proposed checks and patches manually. Tools never write files or update prompts. Pass complete report objects to comparison and suggestions. Results are JSON encoded as MCP text content. Keep individual requests below 4 MiB.

## Optional staging access

Set these variables in the server process environment through your client or secret manager. Only enable staging for trusted clients with tool confirmation turned on.

| Variable | Value |
| --- | --- |
| `ECHOTEST_MCP_STAGING` | Exactly `enabled` |
| `ECHOTEST_MCP_SUITE` | Absolute path to a trusted, read-only text suite in JSON |
| `AGENT_URL` | Operator-approved staging webhook or chat completions endpoint |
| `AGENT_MODEL` | Optional model ID to switch to chat completions |
| `AGENT_KEY` | Optional bearer token |

The tool accepts no endpoint, credentials, custom text, path or suite from the caller. Staging can incur charges and trigger actions. Use a sandbox agent with real-world actions disabled. Each run has a two-minute deadline. AI judging and audio scenarios are excluded. Staging returns status, timings, failure types, numbered labels and hashed case IDs. It omits raw replies and suite prompts. An edited case changes its hash and loses comparison coverage. Keep confidential data out of reports you share with MCP clients.

Run `node --test integrations/mcp/server.test.mjs` from the root to verify stdio and a loopback webhook.
