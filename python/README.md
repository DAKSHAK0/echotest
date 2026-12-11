# Python client for EchoTest Platform

Use Python 3.10 or later. Run the example from the repository root after starting the [platform](../platform/) and its worker. Set `ECHOTEST_URL` to the API base URL and `ECHOTEST_TOKEN` to a runner or admin token. The server selects the target agent for your workspace. Use synthetic data and a staging agent.

```python
import json
import os
import uuid
from pathlib import Path
from python.echotest import EchoTest

client = EchoTest(os.environ["ECHOTEST_URL"], os.environ["ECHOTEST_TOKEN"])
suite = json.loads(Path("suite.json").read_text(encoding="utf-8"))
if isinstance(suite, dict):
    suite = suite["scenarios"]
key = str(uuid.uuid4())
job = client.submit(suite, key=key, repeat=2)
print("Submitted", job["id"])
result = client.wait(job["id"], timeout=600)
print(result["state"])
if result.get("report"):
    print(result["report"]["gate"])
raise SystemExit(0 if result["state"] == "passed" else 1)
```

Save the key before submission if you need recovery across processes. Reuse it for retries with identical inputs while the job exists. Each new key can create a billable run. The API accepts 1–20 repeats per text suite. Audio clips and AI judging require the local runner.

Use `client.get(id)` for a single status check. Polling stops on passed, blocked, failed or interrupted. A timeout leaves the job in place. HTTP failures raise `APIError` with a numeric `status`. Network and timeout exceptions propagate to the caller. The client rejects redirects and allows plain HTTP only on loopback.

Use `client.health()` for database health and `client.metrics()` for counts. Admins can call `client.audit()` and `client.delete(id)`. Deletion removes a queued or finished job permanently. See the [OpenAPI contract](../platform/openapi.yaml).

Run `python3 -B -m unittest discover -s python` for isolated HTTP tests with a local mock server.
