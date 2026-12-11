# Optional CI checks

These templates are inactive in this folder. They assume an EchoTest checkout with Node.js 22+ and use the [smoke policy](../../examples/policy.yaml). Run from the repository root.

```sh
npm ci
node integrations/ci/check.mjs
node --test integrations/ci/check.test.mjs
```

After dependency installation these commands need no credentials or network access. The offline smoke test uses simulated responses and timing. It checks two scenarios three times each. The local tests repeat that command and verify the notification payload with a mock.

## GitHub

Copy [github.yml](github.yml) to `.github/workflows/echotest-smoke.yml` to enable it. Pull requests run the offline examples. Open the check's **Summary** tab from the pull request to see the aggregate table. This needs only read access to the repository and writes no PR comments.

The same workflow runs daily at 04:17 UTC on the default branch. It stays offline unless the repository variable `ECHOTEST_STAGING` is `enabled`. To exercise a staging agent, set the repository secrets `AGENT_URL`, optional `AGENT_KEY` and optional `AGENT_MODEL` for chat completions. The staging step receives secrets on scheduled runs only. Review the default branch and test suite before enabling it. The schedule can generate billable requests.

## GitLab

Add the following to the repository's `.gitlab-ci.yml`. Merge requests receive a JUnit report under Tests. Its one-day artifact includes scenario names, so keep them synthetic.

```yaml
include:
  - local: /integrations/ci/gitlab.yml
```

Under **Build → Pipeline schedules**, target the protected default branch and choose a cron interval. For staging, set the same variables in the project's CI/CD settings. Protect secrets, mask sensitive values, and keep them unavailable to merge request pipelines. The scheduled GitLab job runs the staging suite in place of the offline suite only when explicitly enabled on a protected branch.

## Optional failure alerts

Use a trusted Slack-compatible incoming webhook that accepts an HTTPS POST with a JSON `text` field. Store its URL as the secret `ECHOTEST_WEBHOOK` and set `ECHOTEST_NOTIFY` to `enabled`. Both templates additionally require staging to be enabled. To turn alerts off, remove the notification variable.

Only a failed staging gate invokes the webhook. The payload contains aggregate counts and a fixed message. The script omits credentials, transcripts, endpoint addresses and test names. Configuration errors exit with code 2 and are visible in CI. A failed gate exits with 1 even if the alert fails. A successful gate exits with 0. No raw reports are uploaded.

The CLI wrapper accepts `--staging` for the real agent, `--notify` for the webhook and `--junit` to write `echotest-junit.xml` at the checkout root. Only use the JUnit option in a clean workspace. The CLI refuses to overwrite an existing file.
