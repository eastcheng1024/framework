"""Exercise an extracted development bundle on a Windows runner."""
import json
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright

root = Path(sys.argv[1]).resolve()
python = root/"python/python.exe"
server_script = root/"local-workbench/web_server.py"
runner = root/"bin/tofupilot-local.exe"
procedure = root/"local-workbench/example/procedure.yaml"
subprocess.run([python, "-X", "utf8", "-c", "import ruamel.yaml, web_server, plug_debug"], check=True, timeout=15)
subprocess.run([runner, "validate", procedure], check=True, timeout=20)
# Simulate the Windows association observed in the field without changing
# the runner's registry. This must not affect any served JavaScript.
entry = ("import mimetypes, os, runpy, sys; "
         "mimetypes.add_type('text/plain', '.js'); "
         "script=sys.argv.pop(1); sys.path.insert(0, os.path.dirname(script)); runpy.run_path(script, run_name='__main__')")
with subprocess.Popen([python, "-X", "utf8", "-c", entry, server_script, "--runner", runner, procedure],
                      cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                      encoding="utf-8") as child:
    try:
        first = child.stdout.readline().strip()
        assert first.startswith("Local operator: http://127.0.0.1:"), first
        origin = first.rsplit("/operator/",1)[0].split(": ",1)[1]
        def request(path, data=None):
            body = None if data is None else json.dumps(data).encode()
            req = Request(origin+path, data=body, headers={"Content-Type":"application/json"})
            with urlopen(req, timeout=5) as response:
                return response.read()
        def api(path, data=None):
            return json.loads(request(path, data))
        assert b"workspace" in request("/editor/")
        assert api("/api/procedure")["document"]["name"] == "Local workbench example"
        assert b"studio-debugger" in request("/editor/")
        for path in ("/editor/studio.js", "/operator/operator.js", "/debugger/debugger.js"):
            with urlopen(origin+path, timeout=5) as response:
                assert response.headers.get_content_type() == "text/javascript"
                assert response.headers["X-Content-Type-Options"] == "nosniff"
        with sync_playwright() as app:
            browser = app.chromium.launch(channel="msedge")
            try:
                page = browser.new_page()
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(origin+"/editor/")
                page.locator("#navigation").get_by_text("Check voltage",exact=True).wait_for(timeout=15000)
                page.locator("#language").select_option("zh-CN")
                page.get_by_role("button",name="检查器",exact=True).wait_for(timeout=5000)
                assert not errors, errors
            finally:
                browser.close()
        print("Native Edge rendered the sidebar despite a simulated text/plain .js association.")
        assert api("/api/debug/plugs")["plugs"][0]["key"] == "supply"
        def wait_debug(predicate):
            for _ in range(150):
                status = api("/api/debug/state")
                if predicate(status):
                    return status
                if status["state"] == "error":
                    break
                time.sleep(.10)
            raise AssertionError(status)
        api("/api/debug/connect",{"plug":"supply","overrides":{}})
        wait_debug(lambda s:s["state"]=="connected")
        api("/api/debug/call",{"method":"voltage","args":[],"kwargs":{}})
        measured=wait_debug(lambda s:bool(s["calls"]))["calls"][-1]
        assert measured["ok"] and measured["result"]==5, measured
        api("/api/debug/disconnect",{})
        wait_debug(lambda s:s["state"]=="idle")
        api("/api/run", {})
        cursor = 0
        outcome = None
        for _ in range(300):
            state = api(f"/api/run?after={cursor}")
            cursor = state["cursor"]
            for event in state["events"]:
                if event["type"] == "identify_request":
                    api("/api/input", {"type":"respond","request_id":event["request_id"],
                                       "values":{"serial_number":"DEMO-123"}})
                if event["type"] == "local_outcome":
                    outcome = event["outcome"]
            if not state["active"]:
                break
            time.sleep(.1)
        assert not state["active"] and outcome == "pass", state
        assert Path(state["report"]).is_file(), state["report"]
        print("Bundled Python, editor HTTP API, plugin read (5 V), disconnect, simulated PASS and local report verified.")
    finally:
        child.terminate()
        child.wait(timeout=10)
