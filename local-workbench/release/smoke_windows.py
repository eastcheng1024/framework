"""Exercise an extracted development bundle on a Windows runner."""
import json
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import Request, urlopen

root = Path(sys.argv[1]).resolve()
python = root/"python/python.exe"
server_script = root/"local-workbench/web_server.py"
runner = root/"bin/tofupilot-local.exe"
procedure = root/"local-workbench/example/procedure.yaml"
subprocess.run([python, "-X", "utf8", "-c", "import ruamel.yaml, web_server, plug_debug"], check=True, timeout=15)
subprocess.run([runner, "validate", procedure], check=True, timeout=20)
with subprocess.Popen([python, "-X", "utf8", server_script, "--runner", runner, procedure],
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
