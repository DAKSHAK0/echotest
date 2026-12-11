import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from uuid import uuid4

from echotest import APIError, EchoTest


class TestClient(unittest.TestCase):
    def setUp(self):
        calls = self.calls = []
        self.job = job = str(uuid4())

        class Mock(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                calls.append((self.command, self.path, self.headers, body))
                status, result = 200, {"ok": True}
                if self.path == "/v1/audit":
                    status, result = 403, {"error": "Forbidden"}
                elif self.path == "/v1/metrics":
                    status = 302
                elif self.command == "POST":
                    status, result = 202, {"id": job, "state": "queued"}
                elif self.command == "DELETE":
                    result = {"deleted": True}
                elif self.path.endswith(job):
                    result = {"id": job, "state": "blocked" if len(calls)>2 else "running"}
                self.send_response(status)
                if status == 302:
                    self.send_header("Location", "/healthz")
                self.end_headers()
                self.wfile.write(json.dumps(result).encode())

            do_POST = do_DELETE = do_GET

        server = ThreadingHTTPServer(("127.0.0.1", 0), Mock)
        threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.api = EchoTest(f"http://127.0.0.1:{server.server_port}", "test")

    def test_submit_poll_delete(self):
        scenarios = [{"name": "नमस्ते"}]
        job = self.api.submit(scenarios, key="sample-123", repeat=3)
        method, path, headers, body = self.calls[0]
        self.assertEqual((method, path), ("POST", "/v1/runs"))
        self.assertEqual(headers["Idempotency-Key"], "sample-123")
        self.assertEqual(headers["Authorization"], "Bearer test")
        self.assertEqual(json.loads(body), {"schemaVersion":2,"scenarios":scenarios,"repeat":3})
        self.assertEqual(self.api.wait(job["id"], interval=0.01)["state"], "blocked")
        self.assertEqual(self.api.get(job["id"])["id"], self.job)
        self.assertTrue(self.api.delete(self.job)["deleted"])

    def test_auth_and_redirect(self):
        self.assertTrue(self.api.health()["ok"])
        self.assertNotIn("Authorization", self.calls[0][2])
        for call, code in [(self.api.audit,403), (self.api.metrics,302)]:
            with self.assertRaises(APIError) as err:
                call()
            self.assertEqual(err.exception.status,code)
        self.assertEqual(len(self.calls),3)

    def test_inputs(self):
        with self.assertRaises(ValueError):
            EchoTest("http://example.com", "test")
        with self.assertRaises(ValueError):
            self.api.get("not-a-uuid")
        with self.assertRaises(ValueError):
            self.api.submit([],key="bad")
        with self.assertRaises(ValueError):
            self.api.submit([],key="valid-key",repeat=21)
