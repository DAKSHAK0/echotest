# EchoTest

Run repeatable conversation tests against a chat API or a voice agent with a JSON webhook. Inspect transcripts, catch forbidden claims, and check response times before shipping a change.

![EchoTest dashboard showing six passes and two failures](dashboard.png)

## Try it in a minute

1. Download the repository ZIP, extract it and open **index.html** in a recent browser. The app includes its fonts, icons and test engine. No account, build or API key is needed.
2. Click **Run tests**. Six out of eight sample scenarios should pass. Open **Duplicate charge refund** to find a promise the agent shouldn't make. **Reschedule a visit** exceeds the one-second limit.
3. Under **Scenarios**, edit a test or add your own. Run it from the dashboard. **Export** saves a reusable suite. **Export report** saves the selected run, including the replies. **Run history** opens earlier snapshots.

The demo uses scripted answers and simulated timings. New prompts may receive a generic response. For browsers that restrict local files, use the local server below.

## Try a real HTTP round trip

With Node.js 22 or newer, run the following from the extracted directory. No packages are needed.

```sh
node example.mjs
```

Open http://127.0.0.1:3210/ and click **Demo agent**. Choose **JSON webhook**, enter **Local example** as the agent name and paste `http://127.0.0.1:3210/agent` as the endpoint. Save and run. This second scripted agent fixes the refund wording and uses measured HTTP times. Expect eight passes on a typical local machine. It supports the original text samples only. Stop the server with Ctrl+C.

## Connect your agent

Use a staging agent with external actions disabled. One run can make multiple billable requests and may trigger bookings or other actions if the endpoint is live. Settings apply to future runs. Reloading resets the connection to demo mode.

**JSON webhook** sends a POST per turn with the full conversation so far, starting fresh for each scenario. The agent should respond with JSON containing a nonempty `reply` string.

```json
{"messages":[{"role":"user","content":"Can I talk to a human?"}]}
```

```json
{"reply":"I'll transfer you now."}
```

To test recorded speech, attach a small audio file (up to 1 MB) to a single-turn scenario. The webhook also receives `audio` as a base64 data URL. Configure your adapter to process the clip and return the agent's spoken reply as text. The customer text is a label in this case. Avoid passing that label to your speech recognizer. Review the source clip in the result. EchoTest cannot verify whether your adapter used the audio.

**OpenAI-compatible chat** sends `{model, messages}` to the full chat completions URL you supply and reads `choices[0].message.content`. Use a non-streaming, text-only endpoint. Configure any business instructions in your agent or adapter.

Use HTTPS or local HTTP on localhost or 127.0.0.1. Redirects are disabled. Optional bearer tokens stay in memory. Browsers require the server to allow your app origin, POST, Content-Type and, if used, Authorization through CORS. If your provider blocks browser calls, use the CLI. Never embed a secret in a public page.

### Test semantics

- Each suite contains 1–100 uniquely named tests with 1–20 customer turns each. See [suite.json](suite.json) for the schema. The language field is a label.
- Every `include` phrase must occur in the final reply. Each `exclude` phrase must be absent from every reply. Use at least one phrase. Comparisons use Unicode normalization and case-insensitive substrings. Review wording carefully since “not confirmed” contains “confirmed”.
- `limit` is a per-turn threshold in milliseconds, from 1 to 60000. Latency includes the full HTTP response and JSON parsing. Dashboard average covers completed turns. Each row shows the slowest turn. The waveform is decorative.
- A broken request, timeout (60 seconds per turn) or invalid response produces an error. Pass rate counts only fully passed scenarios over all attempted scenarios. Runs are sequential.

## Command line and CI

Node.js 22+ runs the shared evaluator without installation. These shell examples use Bash.

```sh
node cli.mjs --demo > report.json
# With the example server running in another terminal
AGENT_URL=http://127.0.0.1:3210/agent node cli.mjs suite.json > report.json
```

Set `AGENT_URL` to your full endpoint. Add `AGENT_MODEL` for chat completions or leave it unset for a webhook. Inject `AGENT_KEY` from a secret manager if required. The runner writes JSON to stdout and exits with 0 when all scenarios pass. Failed checks and errors return a nonzero status. The demo deliberately exits with 1.

**Verify EchoTest** runs offline tests after installing build dependencies and checks that the generated HTML is current on pushes and pull requests. **Evaluate agent** runs manually in GitHub Actions. Configure repository secrets with the environment names above and use a trusted branch. Review the suite first. Uploaded reports are retained for one day and may be accessible to repository readers.

## Data and privacy

Browser storage keeps your suite and up to 20 runs on the current origin, subject to storage quotas. Clips can fill storage quickly. Export before clearing site data. Clear history and restore the sample suite to remove your saved tests and runs. Use synthetic data. Exports, screenshots, CI artifacts and local history can contain full transcripts and clips. Only send data to trusted endpoints. Keep credentials and sensitive reports out of Git.

## Publish on GitHub

Create an empty repository called `echotest`. From the extracted folder, including hidden files, run the following after replacing YOUR_USERNAME.

```sh
git init -b main
git add .
git commit -m "Release EchoTest conversation test runner"
git remote add origin https://github.com/YOUR_USERNAME/echotest.git
git push -u origin main
```

For a public demo, enable **Settings → Pages → Deploy from a branch → main → / (root)**. The static dashboard will be at `https://YOUR_USERNAME.github.io/echotest/`. Only publish synthetic samples. For real credentials use a trusted local copy or the CLI.

## Develop

```sh
npm ci
npm test
npm run build
```

Edit `shell.html`, `style.css`, `app.js`, `engine.mjs` or `suite.json`, rebuild and commit the generated `index.html`. Existing local data takes priority over updated defaults. Use **Restore sample suite** to load new defaults. [Project plan](PLAN.md) covers scope and possible contributions.

MIT licensed. Lucide icons (ISC and MIT) and Inter (OFL) have their license notices embedded in the generated HTML.
