# Self-hosted evaluation API

Use this optional service to submit text suites from a trusted network. Open http://127.0.0.1:3220/ and select **Studio → Team workspace**. The dashboard is public to anyone with network access to this service. API requests require authentication. Sign in using your personal token on a trusted deployment. GET /v1/runs lists up to 100 jobs in your tenant. Queue submission and report import are explicit. Separate copies of the portable dashboard cannot sign into this service. The Python client and REST API use a PostgreSQL queue. Separate workers claim one job each with row locking, so Redis is unnecessary for this deployment.

## Local demo

From the repository root with Node.js 22+ and Docker Compose v2, use a fresh checkout without a .env file.

```sh
node platform/setup.mjs
docker compose build api
docker compose up -d --no-build --scale worker=2
curl --retry 15 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:3220/healthz
python3 -B qa/check_service.py
```

The setup script writes a private .env file and refuses to replace an existing one. Keep the generated encryption key separate from backups. The smoke test expects the original demo configuration. Four requests share two unique idempotency keys. Expect two jobs with six of eight tests passing. The quality gate blocks both. Stop with `docker compose down`. The data volume remains.

When the build network requires an internal certificate authority, use a trusted CA bundle with BuildKit. For example, `docker build --secret id=ca,src=/etc/ssl/certs/ca-certificates.crt -t echotest-platform:3.0 .` followed by the same Compose up command. The certificate file is only mounted for the dependency installation.

## Configure a staging deployment

Use a deployment secret manager. Environment variables are visible to anyone with Docker administration access. Changes take effect after recreating the affected service. Stop submissions and drain outstanding work before changing targets.

| Variable | Purpose |
| --- | --- |
| DATABASE_URL | PostgreSQL connection string when running outside Compose. Compose constructs it from DB_PASSWORD. |
| DATA_KEY | 32 random bytes encoded as 64 hex digits for AES-256-GCM. All workers and API processes need the same key. Changing it without migrating data makes previous records unreadable. |
| API_USERS | JSON array of objects with tenant, actor, role and token or subject. Roles are viewer, runner and admin. Optional expires is an ISO timestamp. Use randomly generated tokens of at least 32 characters. |
| OIDC | Optional JSON object with issuer, audience and HTTPS jwks URL. Pre-register subject IDs in API_USERS. Only RS256 and ES256 bearer JWTs with an expiry and matching issuer and audience are supported. Interactive sign-in belongs at the identity provider. |
| AGENTS | Tenant-to-agent JSON map, available only to workers. Example `{"lab":{"url":"https://staging.example.org/agent","type":"webhook","name":"staging"}}`. Chat agents need type chat, a model and a full endpoint. Set the optional key through secret management. |
| DAILY_TURNS | Per-tenant submission cap in customer turns, default 1000 per database day. This limits requests, not dollar spend. Configure a billing cap at the provider. |
| NOTIFICATIONS | Optional map of tenants to HTTPS endpoints with url and optional key for HMAC-SHA256 over the JSON body in X-EchoTest-Signature. Set slack to true for Slack text format. Delivery is best effort. Only job ID, tenant and status are eligible for delivery. |

Use [the Python client](../python/README.md) or the [OpenAPI contract](openapi.yaml). Server configuration chooses the endpoint. Request bodies cannot supply an agent URL. Each tenant may access only its own jobs. Viewers can see reports, runners can additionally schedule work, and admins may delete non-running jobs and read the latest 100 audit events. Revoke a token by removing its user and recreating the API. To disable an identity immediately across replicas, revoke access at the gateway too.

## Operation and limits

- Bind the API to loopback behind an authenticated TLS gateway. Apply network-level rate limits and egress restrictions. The app caps authenticated requests at 120 per identity per minute per process. Use trusted agents with sandbox actions.
- Jobs accept version 2 JSON suites, up to 4 MiB and 20 repetitions. Use local execution for audio, AI judging and custom baselines. The API evaluates absolute default thresholds. Submit retries with the same Idempotency-Key and identical content. Deduplication lasts until deletion or expiry. A worker never automatically replays business actions.
- GET /healthz checks database reachability. Watch authenticated GET /v1/metrics for queued, failed and interrupted counts. Monitor worker logs independently. Job execution has a ten-minute deadline. A running job abandoned for twelve minutes becomes interrupted. Review its effects before resubmitting.
- Inputs and result bodies are encrypted in the database. Tenant names, identifiers, status, request digests and audit metadata remain visible. Reports are limited to 16 MiB each. Workers sweep jobs after seven days and audit events after thirty days. Apply separate backup retention.
- Schedule encrypted backups and perform isolated restores. For a local rehearsal run `docker compose exec -T db pg_dump -U echo -Fc echo > backup.dump`, then create a separate database with `docker compose exec -T db createdb -U echo echo_restore` and import with `docker compose exec -T db pg_restore --exit-on-error -U echo -d echo_restore < backup.dump`. Verify counts and decrypt sample results before a cutover. Never point live workers at a restored queue during a rehearsal.

This is a self-hosted starting point. Validate identity integration, failure recovery, load, storage and operating costs on your own infrastructure before admitting production traffic.
