"""Developer-only bridge to the local Rust plug debugger."""
from collections import deque
import json
import os
import subprocess
import threading
import uuid


class DebugConflict(RuntimeError):
    pass


class DebugSession:
    def __init__(self, project):
        self.project = project
        self.child = None
        self.key = None
        self.methods = []
        self.calls = deque(maxlen=150)
        self.logs = deque(maxlen=200)
        self.state = "idle"
        self.error = None
        self.pending = None
        self.cleanup = None

    @property
    def busy(self):
        return self.child is not None

    def status(self):
        with self.project.lock:
            return dict(key=self.key, state=self.state, methods=self.methods,
                        calls=list(self.calls), logs=list(self.logs), error=self.error,
                        pending=self.pending, cleanup=self.cleanup)

    def start(self, data):
        key, overrides = data.get("plug"), data.get("overrides", {})
        if not isinstance(key,str) or not isinstance(overrides,dict):
            raise ValueError("Select a declared plug and provide configuration as an object")
        with self.project.lock:
            if self.busy or self.project.child is not None:
                raise DebugConflict("A debugger session or a test is already running")
            if key not in self.declared():
                raise ValueError("Unknown plug")
            suffix = self.project.runner.suffix if self.project.runner.suffix.lower()==".exe" else ""
            runner = self.project.runner.with_name("tofupilot-plug-debug"+suffix)
            if not runner.is_file():
                raise ValueError("Build tofupilot-plug-debug with the local-only feature first")
            argv = [str(runner),str(self.project.path),str(self.project.interpreter),key]
            env = {**os.environ, "TP_PLUG_OVERRIDE_JSON": json.dumps(overrides,ensure_ascii=False,allow_nan=False)}
            self.child = subprocess.Popen(argv, stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                                         stderr=subprocess.STDOUT,text=True,encoding="utf-8",errors="replace",
                                         cwd=self.project.path.parent,bufsize=1,env=env)
            self.key = key
            self.state = "connecting"
            self.methods = []
            self.calls.clear()
            self.logs.clear()
            self.error = self.pending = self.cleanup = None
            threading.Thread(target=self.read,args=(self.child,),daemon=True).start()
            return self.status()

    def declared(self):
        # Only YAML declarations can be opened. Misspelled/forged keys never
        # launch a process, and Rust resolves the declaration independently.
        from ruamel.yaml import YAML
        doc=YAML(typ="safe").load(self.project.path.read_text(encoding="utf-8-sig"))
        output={}
        for plug in (doc or {}).get("plugs",[]) or []:
            if isinstance(plug,dict) and plug.get("key") and plug.get("enabled",True):
                output[plug["key"]]={"key":plug["key"],"name":plug.get("name") or plug["key"],
                                     "python":plug.get("python",""),"config":plug.get("with",plug.get("config",{}))}
        return output

    def call(self,data):
        args, kwargs = data.get("args",[]),data.get("kwargs",{})
        name = data.get("method")
        if not isinstance(name,str) or not isinstance(args,list) or not isinstance(kwargs,dict):
            raise ValueError("A method, JSON array and JSON object are required")
        with self.project.lock:
            if self.state != "connected" or self.pending is not None:
                raise DebugConflict("Wait until the plug is connected and idle")
            if name not in {m.get("name") for m in self.methods}:
                raise ValueError("Method is unavailable in this session")
            command={"type":"call","id":str(uuid.uuid4()),"method":name,"args":args,"kwargs":kwargs}
            self.send(command)
            self.pending = command["id"]
            return self.status()

    def send(self, command):
        if self.child is None:
            raise DebugConflict("Debugger is not connected")
        try:
            self.child.stdin.write(json.dumps(command,ensure_ascii=False,allow_nan=False)+"\n")
            self.child.stdin.flush()
        except (OSError,ValueError) as exc:
            raise DebugConflict("Debugger process is no longer accepting commands") from exc

    def disconnect(self, _data):
        with self.project.lock:
            if self.child is not None and self.state!="disconnecting":
                self.send({"type":"disconnect"})
                self.state="disconnecting"
            return self.status()

    def read(self, child):
        try:
            for line in child.stdout:
                try:
                    event = json.loads(line)
                except ValueError:
                    event={"type":"debug_log","message":line.strip()[:3000]}
                if not isinstance(event,dict):
                    continue
                with self.project.lock:
                    kind=event.get("type")
                    if kind=="debug_connected":
                        if self.state!="disconnecting":
                            self.state="connected"
                        self.methods=event.get("methods",[])
                    elif kind=="debug_result":
                        self.pending=None
                        self.calls.append(event)
                    elif kind=="debug_error":
                        self.error=event.get("error") or "Debugger error"
                    elif kind=="debug_disconnected":
                        self.cleanup=event.get("cleanup_confirmed",event.get("clean"))
                        self.state="disconnecting"
                    elif kind=="plug_log":
                        entry=event.get("log",event.get("entry",event))
                        self.logs.append(entry)
                    elif kind=="debug_log":
                        self.logs.append(event)
        finally:
            code=child.wait()
            child.stdout.close()
            child.stdin.close()
            with self.project.lock:
                self.child = None
                self.pending = None
                self.state = "idle" if code==0 else "error"
                if code and not self.error:
                    self.error="Debugger exited before completing the session"
