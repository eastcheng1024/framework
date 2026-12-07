"""Mock-only end-to-end checks for the isolated Main phase preview."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from web_server import LocalServer, Project


RUNNER = os.environ.get("TP_LOCAL_RUNNER")
EXAMPLE = Path(__file__).parent / "example"


@unittest.skipUnless(RUNNER, "Set TP_LOCAL_RUNNER to the local Rust host")
class PhasePreviewTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.reports = self.root / "reports"
        self.procedure = self.root / "example" / "procedure.yaml"
        shutil.copytree(EXAMPLE, self.procedure.parent)
        env = patch.dict(os.environ, {"TOFUPILOT_HOME": str(self.root)})
        env.start()
        self.addCleanup(env.stop)
        # All added phases are in-process Python functions with no device I/O.
        phases = self.procedure.parent / "phases" / "preview.py"
        phases.write_text(
            "def marker(log):\n    log.info('mock preview marker')\n", encoding="utf-8"
        )
        src = self.procedure.read_text(encoding="utf-8")
        src = src.replace("main:\n", """setup:
  - name: Prepare
    key: prepare
    python: phases.preview:marker
main:
  - name: First requirement
    key: first_requirement
    python: phases.preview:marker
  - name: Last requirement
    key: last_requirement
    python: phases.preview:marker
    depends_on: [first_requirement]
  - name: Unrelated
    key: unrelated
    python: phases.preview:marker
  - name: Disabled
    key: disabled
    enabled: false
    python: phases.preview:marker
""", 1)
        src = src.replace("    key: voltage\n", "    key: voltage\n    depends_on: [last_requirement]\n")
        self.procedure.write_text(src, encoding="utf-8")

    def serve(self, operator_only):
        project = Project(self.procedure, Path(RUNNER).resolve(), Path(sys.executable),
                          self.reports, operator_only)
        self.server = LocalServer(project)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def request(self, path, payload=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        try:
            connection.request("GET" if payload is None else "POST", path,
                               json.dumps(payload) if payload is not None else None,
                               {"Content-Type": "application/json"})
            response = connection.getresponse()
            return response.status, json.loads(response.read())
        finally:
            connection.close()

    def revision(self):
        return hashlib.sha256(self.procedure.read_bytes()).hexdigest()

    def preview(self, **target):
        return self.request("/api/phase-preview", {"revision": self.revision(), **target})

    def finish(self):
        deadline = time.monotonic() + 15
        cursor, all_events = 0, []
        while time.monotonic() < deadline:
            code, status = self.request(f"/api/run?after={cursor}")
            self.assertEqual(code, 200, status)
            cursor = status["cursor"]
            all_events.extend(status["events"])
            for event in status["events"]:
                if event["type"] == "identify_request":
                    code, response = self.request("/api/input", {
                        "type": "respond", "request_id": event["request_id"],
                        "values": {"serial_number": "DEMO-731"}
                    })
                    self.assertEqual(code, 200, response)
            if not status["active"]:
                return status, all_events
            time.sleep(0.04)
        self.fail("Mock run did not finish")

    def test_target_dependency_closure_guards_and_report(self):
        self.serve(operator_only=False)
        before = self.procedure.read_bytes()
        code, scope = self.preview(phase_name="Check voltage")
        self.assertEqual(code, 200, scope)
        self.assertEqual(scope["phase_key"], "voltage")
        self.assertEqual([p["key"] for p in scope["setup"]], ["prepare"])
        self.assertEqual([p["key"] for p in scope["main"]],
                         ["first_requirement", "last_requirement", "voltage"])
        self.assertEqual([p["key"] for p in scope["teardown"]], ["teardown"])
        for invalid in ("prepare", "teardown", "disabled", "unknown"):
            self.assertEqual(self.preview(phase_key=invalid)[0], 400, invalid)
        self.assertEqual(self.request("/api/run", {"phase_key": "voltage", "revision": self.revision()})[0], 409)
        self.assertEqual(self.request("/api/run", {"phase_key": "voltage", "revision": "stale", "scope": scope})[0], 409)
        _, idle = self.request("/api/run")
        self.assertFalse(idle["active"])
        self.assertFalse(self.reports.exists())
        code, started = self.request("/api/run", {"phase_key": "voltage", "revision": self.revision(), "scope": scope})
        self.assertEqual(code, 200, started)
        status, events = self.finish()
        self.assertEqual(status["mode"], "phase_preview")
        self.assertEqual(status["scope"], scope)
        completed = {e["phase_key"] for e in events if e.get("type") == "job_complete"}
        self.assertEqual(completed, {"prepare", "first_requirement", "last_requirement", "voltage", "teardown"})
        self.assertTrue(any(e.get("type") == "local_outcome" and e["outcome"] == "pass"
                            and e["mode"] == "phase_preview" for e in events))
        self.assertEqual(Path(status["report"]).relative_to(self.reports).parts[0], "phase-previews")
        self.assertEqual(self.procedure.read_bytes(), before)
        self.assertEqual(self.request("/api/run", {})[0], 200)
        full, _ = self.finish()
        self.assertEqual(full["mode"], "full")
        self.assertIsNone(full["scope"])

    def test_operator_only_cannot_start_or_plan_partial_run(self):
        self.serve(operator_only=True)
        self.assertEqual(self.preview(phase_key="voltage")[0], 404)
        self.assertEqual(self.request("/api/run", {"phase_key": "voltage", "revision": self.revision()})[0], 409)
        self.assertFalse(self.request("/api/run")[1]["active"])


if __name__ == "__main__":
    unittest.main()
