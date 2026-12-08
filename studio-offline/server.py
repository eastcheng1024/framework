"""Loopback-only web host for the independent, source-built Studio engine."""
from __future__ import annotations

import argparse
from collections import deque
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import StringIO
import json
import mimetypes
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import threading
import webbrowser

from ruamel.yaml import YAML

HERE = Path(__file__).resolve().parent
LIMIT = 2 * 1024 * 1024
BOUND = ("setup", "main", "teardown")


def checksum(source):
    return sha256(source.encode("utf-8")).hexdigest()


def offline_env(state):
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("TOFUPILOT_")}
    return {**env, "TOFUPILOT_HOME": str(state), "PYTHONUTF8": "1"}


class Child:
    def __init__(self, args, cwd, env):
        self.proc = subprocess.Popen(args, cwd=cwd, env=env, stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                     text=True, encoding="utf-8", errors="replace", bufsize=1)
        self.records = deque(maxlen=1000)
        self.lock = threading.Lock()
        self.done = None
        self.thread = threading.Thread(target=self.read, daemon=True)

    def read(self):
        for line in self.proc.stdout:
            try:
                evt = json.loads(line)
                if not isinstance(evt, dict):
                    raise ValueError()
            except ValueError:
                evt = {"type":"diagnostic", "text":line.strip()}
            with self.lock:
                self.records.append(evt)
        result = self.proc.wait()
        with self.lock:
            self.done = result

    def emit(self, message):
        with self.lock:
            if self.done is not None:
                raise ValueError("Session already finished")
            self.proc.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
            self.proc.stdin.flush()

    def snapshot(self):
        with self.lock:
            return {"exit": self.done, "events":list(self.records)}


class Project:
    def __init__(self, procedure, engine, interpreter, data):
        self.path = procedure.resolve(strict=True)
        self.engine = engine.resolve(strict=True)
        self.python = str(Path(interpreter).absolute())  # Keep a venv symlink intact.
        self.data = data.resolve()
        self.data.mkdir(parents=True, exist_ok=True)
        self.env = offline_env(self.data)
        self.lock = threading.RLock()
        self.run = self.plug = None

    def command(self, *args, source=None):
        p = subprocess.run([str(self.engine), *args], cwd=self.path.parent, env=self.env,
                           input=source, capture_output=True, timeout=25,
                           text=True, encoding="utf-8", errors="replace")
        records = []
        for line in p.stdout.splitlines():
            try:
                record = json.loads(line)
                if isinstance(record, dict):
                    records.append(record)
            except ValueError:
                pass
        if p.returncode != 0:
            raise ValueError(next((r["error"] for r in records if r.get("type") == "local_error"),
                                  p.stderr.strip() or "Engine did not validate the procedure"))
        return records

    def read(self):
        with self.lock:
            source = self.path.read_bytes().decode("utf-8")
            definition = None
            error = None
            try:
                definition = next(e["definition"] for e in self.command("inspect", str(self.path))
                                  if e.get("type") == "procedure")
            except (ValueError, StopIteration) as exc:
                error = str(exc)
            return {"source":source, "revision":checksum(source), "file":self.path.name,
                    "definition":definition, "error":error}

    def idle(self):
        return not any(child and child.snapshot()["exit"] is None for child in (self.run,self.plug))

    def write(self, body):
        with self.lock:
            if not self.idle():
                raise ValueError("Stop the run or disconnect the plug before editing")
            state = self.read()
            if state["revision"] != body.get("revision"):
                raise ValueError("The source changed; reload before editing")
            action = body.get("action")
            if action == "yaml":
                source = body.get("source")
                if not isinstance(source, str) or len(source.encode("utf-8")) > LIMIT:
                    raise ValueError("Invalid YAML body")
            else:
                codec = YAML()
                codec.preserve_quotes = True
                codec.indent(mapping=2, sequence=4, offset=2)
                doc = codec.load(state["source"])
                if not isinstance(doc, dict):
                    raise ValueError("A procedure mapping is required")
                stage = body.get("stage")
                if stage not in BOUND:
                    raise ValueError("Unknown stage")
                phases = doc.get(stage, [])
                key = body.get("phase")
                matches = [i for i, row in enumerate(phases) if isinstance(row, dict)
                           and row.get("key") == key and "uses" not in row]
                if len(matches) != 1:
                    raise ValueError("Edit directly authored phases here; nested phases are read-only")
                index = matches[0]
                if action == "move":
                    delta = body.get("delta")
                    if type(delta) is not int or delta not in (-1, 1) or not 0 <= index + delta < len(phases):
                        raise ValueError("Cannot move beyond this stage")
                    phases.insert(index + delta, phases.pop(index))
                elif action == "limit":
                    measure, validator, expected = (body.get(k) for k in ("measurement","validator","value"))
                    if type(measure) is not int or measure < 0 or type(validator) is not int or validator < 0:
                        raise ValueError("Invalid validator index")
                    if type(expected) not in (int,float) or not __import__("math").isfinite(expected):
                        raise ValueError("This editor accepts finite numeric limits")
                    try:
                        target = phases[index]["measurements"][measure]["validators"][validator]
                        if not isinstance(target, dict) or not isinstance(target.get("expected_value"), (int,float)) or isinstance(target.get("expected_value"), bool):
                            raise ValueError("Use the YAML editor for non-numeric validators")
                        target["expected_value"] = expected
                    except (KeyError, IndexError, TypeError):
                        raise ValueError("This measurement has no such validator") from None
                else:
                    raise ValueError("Unknown action")
                out = StringIO()
                codec.dump(doc, out)
                source = out.getvalue()
            self.command("validate-text", str(self.path), source=source)
            with tempfile.NamedTemporaryFile(dir=self.path.parent, prefix=".studio-", delete=False) as f:
                tmp = Path(f.name)
                f.write(source.encode("utf-8"))
                f.flush()
                os.fsync(f.fileno())
            try:
                if checksum(self.path.read_bytes().decode("utf-8")) != state["revision"]:
                    raise ValueError("The source changed; reload before editing")
                tmp.chmod(self.path.stat().st_mode & 0o777)
                os.replace(tmp, self.path)
            finally:
                tmp.unlink(missing_ok=True)
            return self.read()

    def launch(self, body, plugin=False):
        with self.lock:
            if not self.idle():
                raise ValueError("A run or plug session is already active")
            state = self.read()
            definition = state["definition"]
            if definition is None:
                raise ValueError(state["error"] or "Invalid procedure")
            if state["revision"] != body.get("revision"):
                raise ValueError("The source changed; reload before running")
            if plugin:
                name = body.get("key")
                overrides = body.get("with", {})
                if not isinstance(overrides, dict) or name not in [p["key"] for p in definition.get("plugs",[])]:
                    raise ValueError("Invalid plug or constructor parameters")
                exec_args = [str(self.engine), "plugin", str(self.path), self.python, name]
            else:
                phase = body.get("phase")
                if phase is not None and phase not in [p["key"] for p in definition.get("main",[])]:
                    raise ValueError("Only Main phases can be run individually")
                exec_args = [str(self.engine), "run", str(self.path), self.python, str(self.data/"results")]
                if phase:
                    exec_args.append(phase)
            child = Child(exec_args, self.path.parent, self.env)
            if plugin:
                self.plug = child
                child.thread.start()
                child.emit({"with":overrides})
            else:
                self.run = child
                child.thread.start()
            return child.snapshot()

    def input(self, body, plugin=False):
        with self.lock:
            child = self.plug if plugin else self.run
            if child is None:
                raise ValueError("No session")
            if not isinstance(body, dict):
                raise ValueError("Invalid input")
            action = body.get("type")
            if action not in ({"call","disconnect"} if plugin else {"respond","press","stop"}):
                raise ValueError("Invalid input action")
            child.emit(body)
            return child.snapshot()

    def close(self):
        for item, action in [(self.run, "stop"), (self.plug, "disconnect")]:
            if item and item.proc.poll() is None:
                try:
                    item.emit({"type":action})
                    item.proc.wait(timeout=8)
                except (ValueError,OSError,subprocess.TimeoutExpired):
                    item.proc.terminate()
                    try:
                        item.proc.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        item.proc.kill()


class LocalServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, project):
        self.project = project
        self.token = secrets.token_urlsafe(24)
        super().__init__(("127.0.0.1",0), Handler)
        self.origin = f"http://127.0.0.1:{self.server_port}"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        return

    def send(self, status, content, kind="application/json; charset=utf-8"):
        if not isinstance(content, bytes):
            content = json.dumps(content, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(content)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("Content-Security-Policy",
            "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; "
            "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(content)

    def local_host(self):
        return self.headers.get("Host") == self.server.origin.removeprefix("http://")

    def do_GET(self):
        if not self.local_host():
            return self.send(403,{"error":"Invalid local origin"})
        if self.path in ("/","/app.js","/app.css"):
            name = "index.html" if self.path == "/" else self.path[1:]
            mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
            return self.send(200,(HERE/"web"/name).read_bytes(),mime+"; charset=utf-8")
        p = self.server.project
        try:
            if self.path == "/api/project":
                return self.send(200,{**p.read(), "token":self.server.token})
            if self.path in ("/api/run", "/api/plug"):
                child = p.run if self.path == "/api/run" else p.plug
                return self.send(200,child.snapshot() if child else None)
            self.send(404,{"error":"Not found"})
        except (ValueError,OSError,subprocess.TimeoutExpired) as exc:
            self.send(400,{"error":str(exc)})

    def do_POST(self):
        if (not self.local_host() or self.headers.get("Origin") != self.server.origin
                or not secrets.compare_digest(self.headers.get("X-Studio-Token",""),self.server.token)):
            return self.send(403,{"error":"Invalid local origin or session"})
        p = self.server.project
        routes = {"/api/save":p.write,"/api/run":p.launch,"/api/plug":lambda b:p.launch(b,True),
                  "/api/run/input":p.input,"/api/plug/input":lambda b:p.input(b,True)}
        action = routes.get(self.path)
        if action is None:
            return self.send(404,{"error":"Not found"})
        try:
            size = int(self.headers.get("Content-Length",0))
            if not 0 < size <= LIMIT:
                raise ValueError("Invalid request size")
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError("Expected an object")
            self.send(200,action(body))
        except (ValueError,OSError,subprocess.TimeoutExpired) as exc:
            self.send(400,{"error":str(exc)})


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("procedure",type=Path,nargs="?",default=HERE/"demo"/"procedure.yaml")
    args.add_argument("--engine",type=Path,default=HERE.parent/"target"/"release"/
                      ("studio-offline-engine.exe" if os.name=="nt" else "studio-offline-engine"))
    args.add_argument("--python",default=sys.executable)
    args.add_argument("--data",type=Path,default=HERE/"local-data")
    args.add_argument("--no-open",action="store_true")
    opts=args.parse_args()
    project=Project(opts.procedure,opts.engine,opts.python,opts.data)
    with LocalServer(project) as server:
        print(server.origin+"/",flush=True)
        if not opts.no_open:
            threading.Thread(target=webbrowser.open,args=(server.origin+"/",),daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            project.close()

if __name__ == "__main__":
    main()
