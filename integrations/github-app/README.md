# GitHub App for staging reports

The app posts a compact EchoTest summary on an open pull request after a maintainer dispatches a trusted workflow. It checks the webhook signature, installation, repository, workflow ID, default branch commit, run attempt and current PR head. It reads a bounded numeric summary from a successful CI job name through GitHub's API. This avoids uploading transcripts or downloading artifacts from pull requests.

## Installation

1. From a trusted EchoTest checkout, review and copy [workflow.example.yml](workflow.example.yml) to `.github/workflows/echotest-staging.yml` on your protected default branch. The template expects EchoTest's CLI, suite and summary script at the paths shown. Customize `suite.json` for the staging agent. It only checks out the trusted workflow commit. Never add a checkout of the PR branch or run code supplied through PR metadata.
2. Create an `echotest-staging` GitHub environment restricted to the default branch with required reviewers. Set `AGENT_URL` and optional `AGENT_MODEL` and `AGENT_KEY` in that environment. Use a controlled staging service with side effects disabled. Protect workflow edits, CLI sources and dependency changes. Keep the GitHub App private key and webhook secret outside Actions.
3. Register a GitHub App with repository permissions **Actions read**, **Contents read** and **Pull requests write**. Subscribe to **Workflow run**. Use an HTTPS webhook pointing to `/webhook`, JSON payloads, SSL verification and a long random secret. Install only on the intended repository.
4. On the server, set the variables below using your secret manager. Run `node integrations/github-app/server.mjs` with Node.js 22+. No extra npm packages are required by the listener. It binds to loopback. Forward HTTPS through a reverse proxy that preserves the original request bytes and headers.
5. Confirm that the staging service actually runs the PR head you want to test. Manually dispatch **EchoTest staging** on the default branch with the PR number. The workflow cannot attest which code is deployed to a remote endpoint. Keep the deployment fixed until testing completes. Each dispatch can trigger billable requests and one public comment on a public PR.

| Variable | Description |
| --- | --- |
| `GH_APP_ID` | Numeric GitHub App ID |
| `GH_INSTALLATION_ID` | Numeric ID of the app installation |
| `GH_WORKFLOW_ID` | Numeric ID of the trusted workflow, available via `gh workflow list --all` |
| `GH_REPOSITORY` | Exact `owner/repository` name |
| `GH_APP_KEY_FILE` | Path to the app RSA private key PEM outside the checkout |
| `GH_WEBHOOK_SECRET` | Shared webhook secret of 32 or more characters |
| `PORT` | Optional listener port, default 3411 |

## Operation

The template requests a strict run and the summary script recomputes the gate with a 100% pass requirement. The PR number, head SHA, decision, passing count, total, errors, flaky count and p95 latency are the only report data embedded in the summary job name. The comment includes those metrics and a link to the workflow run. A separate verdict job fails on a blocked gate.

The listener handles a single repository with up to 100 workflow jobs. Invalid signatures return HTTP 401, ignored events and successful deliveries return 204, and GitHub API failures return 502. Only completed manual runs updated within 15 minutes are eligible. If the default branch or PR advances, dispatch a fresh run. Duplicate suppression uses a per-process cache and a check for the app's marker in up to 100 PR comments. Run a single replica. Deduplication is best effort across restarts and concurrent servers.

Run `node --test integrations/github-app/server.test.mjs` from the checkout root. Tests generate an ephemeral RSA key and use an injected mock GitHub API. They never post to GitHub.

For a comparison, set BASELINE_URL in the protected environment. Configure BASELINE_MODEL and BASELINE_KEY independently if needed. The workflow evaluates the same suite against this second staging endpoint first. This can double requests and charges. The comment adds baseline passes, total and regression count. Coverage and regression rules participate in the gate. Without BASELINE_URL the report evaluates only the candidate.
