"""Local debugger regression against the real mock plug service."""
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


@unittest.skipUnless(RUNNER, "Set TP_LOCAL_RUNNER to the built runner (with debugger next to it)")
class PlugDebugTest(unittest.TestCase):
    def test_persistent_calls_and_run_interlock(self):
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{"TOFUPILOT_HOME":tmp}):
            root=Path(tmp)
            shutil.copytree(Path(__file__).parent/"example", root/"demo")
            procedure=root/"demo"/"procedure.yaml"
            original=procedure.read_bytes()
            (root/"demo/plugs/supply.py").write_text(
                "class Supply:\n"
                "    def __init__(self,value: float=5.0):\n"
                "        self.value=value\n"
                "    def voltage(self):\n"
                "        return self.value\n"
                "    def set_voltage(self,value: float):\n"
                "        self.value=value\n"
                "    def _private(self):\n"
                "        raise AssertionError('not callable')\n"
                "    def __del__(self):\n"
                "        from pathlib import Path\n"
                "        Path(__file__).with_suffix('.cleaned').write_text('yes')\n",
                encoding="utf-8",
            )
            project=Project(procedure,Path(RUNNER).resolve(),Path(sys.executable),root/"reports",False)
            server=LocalServer(project)
            threading.Thread(target=server.serve_forever,daemon=True).start()
            def send(path, obj=None):
                with __import__("contextlib").closing(http.client.HTTPConnection(
                    "127.0.0.1",server.server_port,timeout=10
                )) as conn:
                    kwargs={} if obj is None else {"body":json.dumps(obj),"headers":{"Content-Type":"application/json"}}
                    conn.request("GET" if obj is None else "POST",path,**kwargs)
                    r=conn.getresponse()
                    return r.status,json.loads(r.read())
            def until(predicate):
                deadline=time.monotonic()+12
                while time.monotonic()<deadline:
                    code,current=send("/api/debug/state")
                    self.assertEqual(code,200,current)
                    if current["error"]:
                        self.fail(current["error"])
                    if predicate(current):
                        return current
                    time.sleep(.04)
                self.fail("Debugger wait expired")
            try:
                self.assertEqual(send("/api/debug/connect",{"plug":"bogus"})[0],400)
                code,data=send("/api/debug/connect",{"plug":"supply","overrides":{"value":3.1}})
                self.assertEqual(code,200,data)
                s=until(lambda x:x["state"]=="connected")
                self.assertTrue({"voltage","set_voltage"}<={m["name"] for m in s["methods"]})
                self.assertNotIn("_private",{m["name"] for m in s["methods"]})
                self.assertEqual(send("/api/run",{})[0],409)
                self.assertEqual(send("/api/debug/call",{"method":"_private"})[0],400)
                for i,data in enumerate((
                    {"method":"voltage"},
                    {"method":"set_voltage","kwargs":{"value":4.6}},
                    {"method":"voltage"},
                )):
                    self.assertEqual(send("/api/debug/call",data)[0],200)
                    until(lambda x:len(x["calls"])==i+1)
                s=until(lambda x:len(x["calls"])>=3)
                self.assertEqual([c["result"] for c in s["calls"]],[3.1,None,4.6])
                self.assertEqual(send("/api/debug/disconnect",{})[0],200)
                s=until(lambda x:x["state"]=="idle")
                self.assertTrue((root/"demo/plugs/supply.cleaned").exists())
                self.assertEqual(procedure.read_bytes(),original)
            finally:
                if project.debugger.busy:
                    child=project.debugger.child
                    project.debugger.disconnect({})
                    if child:
                        child.wait(timeout=20)
                server.shutdown()
                server.server_close()


if __name__=="__main__":
    unittest.main()
