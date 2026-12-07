"""Standalone integration tests; do not need the vendor CLI or a real fixture."""
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest

from editor import Document

EXAMPLE = Path(__file__).parent / "example"
RUNNER = Path(os.environ["TP_LOCAL_RUNNER"]).resolve() if "TP_LOCAL_RUNNER" in os.environ else None


@unittest.skipUnless(RUNNER, "Set TP_LOCAL_RUNNER to the built engine host")
class WorkbenchTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        shutil.copytree(EXAMPLE, self.root / "example")
        self.proc = self.root / "example" / "procedure.yaml"

    def invoke(self, serial="DEMO-7", retry_bad_serial=False, stop_on=None):
        env = {**os.environ, "TOFUPILOT_HOME": str(self.root), "TOFUPILOT_API_KEY": "must-not-be-inherited", "TOFUPILOT_URL": "http://127.0.0.1:1"}
        with subprocess.Popen([str(RUNNER), "run", str(self.proc), sys.executable,
                               str(self.root / "reports"), "--interactive"], env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              text=True, encoding="utf-8") as child:
            lines = queue.Queue()
            def read():
                for line in child.stdout:
                    lines.put(json.loads(line))
                lines.put(None)
            threading.Thread(target=read, daemon=True).start()
            events, pending, tried_bad_serial = [], None, False
            def send(message):
                child.stdin.write(json.dumps(message) + "\n")
                child.stdin.flush()
            try:
                while (event := lines.get(timeout=20)) is not None:
                    events.append(event)
                    match event["type"]:
                        case "identify_request" if stop_on != "identify_request":
                            pending = event["request_id"]
                            given = "invalid" if retry_bad_serial else serial
                            send({"type": "respond", "request_id": pending, "values": {"serial_number": given}})
                        case "response_error" if retry_bad_serial and not tried_bad_serial:
                            tried_bad_serial = True
                            send({"type": "respond", "request_id": pending, "values": {"serial_number": serial}})
                        case "ui_request":
                            if stop_on != "ui_request" and event.get("config", {}).get("requires_input"):
                                send({"type": "respond", "request_id": event["request_id"], "values": {"reading": "5.0"}})
                    if event["type"] == stop_on:
                        send({"type": "stop"})
                code = child.wait(timeout=10)
            finally:
                if child.poll() is None:
                    child.kill()
        return code, events

    def test_round_trip_comments_validate_save_and_reject_external_edits(self):
        document = Document(self.proc)
        document.stage("main")[0]["name"] = "电压测试"
        document.validate(RUNNER, save=True)
        self.assertIn("# Standalone example", self.proc.read_text(encoding="utf-8"))
        self.assertIn("电压测试", self.proc.read_text(encoding="utf-8"))
        self.assertEqual(Document(self.proc).stage("main")[0]["key"], "voltage")
        self.proc.write_text("external edit", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "outside"):
            document.validate(RUNNER, save=True)
        self.assertEqual(self.proc.read_text(encoding="utf-8"), "external edit")

    def test_invalid_edits_do_not_replace_original(self):
        document = Document(self.proc)
        document.stage("main")[0]["depends_on"] = ["nonexistent"]
        before = self.proc.read_bytes()
        with self.assertRaises(ValueError):
            document.validate(RUNNER, save=True)
        self.assertEqual(before, self.proc.read_bytes())
        self.assertFalse(list(self.proc.parent.glob(".tofupilot-edit-*")))

    def test_pass_scan_retry_and_report(self):
        code, events = self.invoke(retry_bad_serial=True)
        self.assertEqual(code, 0, events)
        outcomes = [event["outcome"] for event in events if event["type"] == "local_outcome"]
        self.assertEqual(outcomes, ["pass"])
        self.assertTrue(any(event["type"] == "response_error" for event in events))
        run = next(event for event in events if event["type"] == "local_run")
        report = Path(run["report"]).read_text(encoding="utf-8")
        self.assertIn("DEMO-7", report)
        self.assertIn("Local teardown finished", report)
        self.assertIn("Simulated supply", report)
        self.assertTrue(any(e.get("type") == "measurement_recorded" and e.get("name") == "supply"
                            for e in events), events)
        self.assertNotIn("must-not-be-inherited", report)
        self.assertIsNone(events[-1]["report_error"])

    def test_fail_result_runs_teardown(self):
        phase = self.proc.parent / "phases" / "check_voltage.py"
        phase.write_text(phase.read_text().replace("supply.voltage()", "7.0"))
        code, events = self.invoke()
        self.assertEqual(code, 1, events)
        self.assertTrue(any(e.get("outcome") == "fail" for e in events if e["type"] == "local_outcome"))
        self.assertTrue(any(e.get("message") == "Local teardown finished" for e in events))

    def test_cancel_before_unit_scan(self):
        code, events = self.invoke(stop_on="identify_request", retry_bad_serial=True)
        self.assertNotEqual(code, 0, events)
        self.assertFalse(any(e["type"] == "job_progress" for e in events))

    def test_dashboard_injection_has_no_client(self):
        phase = self.proc.parent / "phases" / "check_voltage.py"
        phase.write_text("def check_voltage(dashboard):\n    raise AssertionError('must not start')\n")
        code, events = self.invoke()
        self.assertNotEqual(code, 0, events)
        self.assertTrue(any("does not provide the dashboard parameter" in str(e) for e in events), events)


if __name__ == "__main__":
    unittest.main()
