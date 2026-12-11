"""Synchronous EchoTest Platform client for Python 3.10+. No dependencies."""

import json
import math
import re
import time
import uuid
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class APIError(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(f"HTTP {status} — {message}")


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def _duration(value):
    if not math.isfinite(value) or value <= 0:
        raise ValueError("Expected a positive finite timeout or interval.")
    return value


def _path(run_id):
    return "/v1/runs/" + str(uuid.UUID(str(run_id)))


class EchoTest:
    """One trusted workspace endpoint and bearer token per client."""

    def __init__(self, url, token, *, timeout=30):
        target = urlsplit(url)
        local = target.hostname in {"localhost", "127.0.0.1", "::1"}
        if (not target.hostname or target.query or target.fragment
                or target.username is not None
                or not (target.scheme == "https" or (local and target.scheme == "http"))):
            raise ValueError("Use HTTPS or local HTTP without embedded credentials.")
        if not token or re.search(r"\s", token):
            raise ValueError("Provide a bearer token.")
        self.url = url.rstrip("/")
        self.timeout = _duration(timeout)
        self._token = token
        self._opener = build_opener(_NoRedirect())

    def _request(self, path, method="GET", body=None, key=None, timeout=None):
        headers = {"Accept": "application/json"}
        if path != "/healthz":
            headers["Authorization"] = "Bearer " + self._token
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            headers["Idempotency-Key"] = key
            data = json.dumps(body, ensure_ascii=False, allow_nan=False).encode()
        request = Request(self.url + path, data=data, method=method, headers=headers)
        try:
            with self._opener.open(request, timeout=timeout or self.timeout) as response:
                return json.load(response)
        except HTTPError as error:
            with error:
                try:
                    message = json.loads(error.read(8192)).get("error", "Request failed")
                except (ValueError, AttributeError):
                    message = "Request failed"
            raise APIError(error.code, message) from None

    def health(self):
        return self._request("/healthz")

    def submit(self, scenarios, *, key, repeat=1):
        """Use the same key when retrying an identical submission."""
        if not re.fullmatch(r"[a-zA-Z0-9._-]{8,128}", key):
            raise ValueError("Invalid idempotency key.")
        if type(repeat) is not int or not 1 <= repeat <= 20:
            raise ValueError("Use 1 to 20 repeats.")
        body = {"schemaVersion": 2, "scenarios": scenarios, "repeat": repeat}
        return self._request("/v1/runs", "POST", body, key)

    def get(self, run_id):
        return self._request(_path(run_id))

    def wait(self, run_id, *, timeout=600, interval=2):
        """Return any terminal state. Timeout does not cancel a queued job."""
        deadline = time.monotonic() + _duration(timeout)
        _duration(interval)
        while (remaining := deadline - time.monotonic()) > 0:
            job = self._request(_path(run_id), timeout=min(remaining, self.timeout))
            if job["state"] not in ("queued", "running"):
                return job
            time.sleep(min(interval, max(0, deadline - time.monotonic())))
        raise TimeoutError("EchoTest run is still pending.")

    def delete(self, run_id):
        return self._request(_path(run_id), "DELETE")

    def metrics(self):
        return self._request("/v1/metrics")

    def audit(self):
        return self._request("/v1/audit")
