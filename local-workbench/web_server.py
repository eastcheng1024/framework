"""Loopback-only local operator and optional development workbench."""
from argparse import ArgumentParser
import ast
from collections import deque
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import threading
from urllib.parse import parse_qs, unquote, urlsplit
from plug_debug import DebugSession, DebugConflict

WEB = Path(__file__).resolve().parent / "web"
# Windows registry associations may label .js as text/plain. Browsers
# correctly refuse that for scripts under nosniff. Use known MIME types.
WEB_TYPES = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "text/javascript",
    ".svg": "image/svg+xml",
}
MAX_PAYLOAD = 2 * 1024 * 1024
MAX_EVENTS = 3500
PY_SCAN_LIMIT = 750


class Conflict(ValueError):
    pass


def python_symbols(path):
    # Static parsing only: the editor never imports an instrument or phase.
    if path.stat().st_size > MAX_PAYLOAD:
        return {"functions": [], "classes": []}
    from tokenize import open as open_source
    with open_source(path) as source:
        tree = ast.parse(source.read(), filename=path.name)
    def params(node):
        args = node.args
        positional = args.posonlyargs + args.args
        defaults = [None] * (len(positional)-len(args.defaults)) + args.defaults
        pairs = list(zip(positional, defaults)) + list(zip(args.kwonlyargs, args.kw_defaults))
        return [{"name": arg.arg, "default": ast.unparse(default) if default is not None else None,
                 "type": ast.unparse(arg.annotation) if arg.annotation else None}
                for arg, default in pairs if arg.arg not in ("self", "cls")]
    functions, classes = [], []
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            functions.append({"name": node.name, "parameters": params(node)})
        if isinstance(node, ast.ClassDef):
            ctor = next((member for member in node.body
                         if isinstance(member, ast.FunctionDef) and member.name == "__init__"), None)
            classes.append({"name": node.name, "parameters": params(ctor) if ctor else []})
    return {"functions": functions, "classes": classes}


def yaml_reader(round_trip=True):
    from ruamel.yaml import YAML
    reader = YAML(typ="rt" if round_trip else "safe")
    reader.preserve_quotes = True
    reader.indent(mapping=2, sequence=4, offset=2)
    return reader


def rewrite(old, new):
    """Preserve comments, order and style where nodes can be matched."""
    from ruamel.yaml.comments import CommentedMap, CommentedSeq
    if isinstance(new, dict):
        node = old if isinstance(old, CommentedMap) else CommentedMap()
        for key in list(node):
            if key not in new:
                del node[key]
        for key, value in new.items():
            node[key] = rewrite(node.get(key), value)
        return node
    if isinstance(new, list):
        node = old if isinstance(old, CommentedSeq) else CommentedSeq()
        current = list(node)
        annotations = dict(node.ca.items)
        if current == new:
            return node
        order = []
        used = set()
        for i, value in enumerate(new):
            def identity(item):
                return (item.get("key") or item.get("uses") or item.get("name")) if isinstance(item, dict) else None
            key = identity(value)
            match = next((j for j, item in enumerate(current) if j not in used and key is not None and identity(item)==key), None)
            if match is None:
                match = next((j for j, item in enumerate(current) if j not in used and item == value), None)
            if match is None and i < len(current) and i not in used and key is None:
                match = i
            if match is not None:
                used.add(match)
            order.append((match, rewrite(current[match] if match is not None else None,value)))
        node[:] = [value for _, value in order]
        node.ca.items.clear()
        node.ca.items.update({i: annotations[before] for i,(before,_) in enumerate(order) if before in annotations})
        return node
    return old if type(old) is type(new) and old == new else new


def plain_yaml(value):
    if isinstance(value, dict):
        if any(not isinstance(key, str) for key in value):
            raise ValueError("The visual editor requires string YAML mapping keys")
        return {key: plain_yaml(item) for key, item in value.items()}
    if isinstance(value, list):
        return [plain_yaml(item) for item in value]
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    raise ValueError(f"The visual editor cannot represent YAML type {type(value).__name__}")


class Project:
    def __init__(self, procedure, runner, interpreter, reports, operator_only):
        self.path, self.runner, self.interpreter, self.reports = procedure, runner, interpreter, reports
        self.operator_only = operator_only
        self.lock = threading.RLock()
        self.debugger = None if operator_only else DebugSession(self)
        self.events = deque(maxlen=MAX_EVENTS)
        self.cursor = 0
        self.child = None
        self.report = None
        self.generation = 0
        self.run_scope = None
        self.cached_procedure = (None, self.path.stem)

    @staticmethod
    def _stage_entries(document):
        for stage in ("setup", "main", "teardown"):
            rows = document.get(stage)
            if isinstance(rows, list):
                for index, item in enumerate(rows):
                    if isinstance(item, dict):
                        yield stage, index, item

    def _sequence_graph(self, raw):
        root = self.path.parent.resolve()
        source = self.path.resolve()
        records = {}
        total = len(raw)
        digest = hashlib.sha256(raw)
        pending = deque()
        def walk(owner, document, depth):
            nonlocal total
            rows = {stage: {} for stage in ("setup", "main", "teardown")}
            for stage, index, item in self._stage_entries(document):
                entry = {k: item[k] for k in ("name", "key", "description", "uses")
                         if isinstance(item.get(k), str)}
                rows[stage][index] = entry
                ref = entry.get("uses", "").strip()
                if not ref or depth >= 8 or ":" in ref or ref.startswith(("~", "/", "\\")):
                    continue
                # Resolve lexical path the same way as the filesystem locator,
                # then check real ancestry. Never follow a path outside the workspace.
                candidates = Path(ref)
                if candidates.suffix.lower() not in (".yaml", ".yml"):
                    continue
                candidate = Path(os.path.abspath(owner.parent / candidates))
                try:
                    target = candidate.resolve()
                except (RuntimeError, OSError):
                    continue
                if target != candidate or not target.is_relative_to(root) or target == source or not target.is_file():
                    continue
                key = target.relative_to(root).as_posix()
                if key not in records:
                    if len(records) >= 80 or total + target.stat().st_size > MAX_PAYLOAD:
                        continue
                    data = target.read_bytes()
                    total += len(data)
                    digest.update(b"\0" + key.encode() + b"\0" + hashlib.sha256(data).digest())
                    try:
                        loaded = yaml_reader().load(data.decode("utf-8-sig"))
                    except (UnicodeError, ValueError):
                        continue
                    except Exception as exc:
                        if type(exc).__module__.startswith("ruamel.yaml"):
                            continue
                        raise
                    if not isinstance(loaded, dict):
                        continue
                    record = {"name": loaded.get("name") if isinstance(loaded.get("name"), str) else key}
                    records[key] = record
                    pending.append((record,target,loaded,depth+1))
                entry["source"] = key
            return rows
        root_rows = walk(source, yaml_reader().load(raw.decode("utf-8-sig")), 0)
        while pending:
            record, target, loaded, depth = pending.popleft()
            record["stages"] = walk(target, loaded, depth)
        return {"root": root_rows, "sources": records, "revision": digest.hexdigest()}

    def edit_sequence_phase(self, payload):
        with self.lock:
            if self.child is not None or (self.debugger and self.debugger.busy):
                raise Conflict("Stop the test or disconnect the plug debugger before editing.")
            root_data = self.path.read_bytes()
            graph = self._sequence_graph(root_data)
            if payload.get("revision") != graph["revision"]:
                raise Conflict("The procedure or a sequence changed. Reload before editing.")
            source, stage, index = (payload.get(k) for k in ("source", "stage", "index"))
            if (not isinstance(source, str) or not isinstance(stage, str)
                    or type(index) is not int or not isinstance(payload.get("name"), str)
                    or not payload["name"].strip() or len(payload["name"]) > 300
                    or not isinstance(payload.get("description"), str) or len(payload["description"]) > 8000):
                raise ValueError("Expected a valid source, stage, phase, name and description")
            item = graph["sources"].get(source, {}).get("stages", {}).get(stage, {}).get(index)
            if item is None or "uses" in item:
                raise ValueError("Only a phase in a referenced local YAML file can be edited")
            path = self.path.parent.resolve() / source
            old = path.read_bytes()
            reader = yaml_reader()
            doc = reader.load(old.decode("utf-8-sig"))
            dest = doc[stage][index]
            dest["name"] = payload["name"].strip()
            if payload["description"]:
                dest["description"] = payload["description"]
            elif "description" in dest:
                del dest["description"]
            buf = io.StringIO()
            reader.dump(doc, buf)
            draft = buf.getvalue()
            result = subprocess.run([str(self.runner), "validate-sequence", str(self.path), str(path)],
                                    input=draft, capture_output=True, text=True, encoding="utf-8",
                                    errors="replace", timeout=25, cwd=self.path.parent)
            if result.returncode:
                messages = []
                for line in result.stdout.splitlines():
                    try:
                        msg = json.loads(line)
                    except ValueError:
                        continue
                    if msg.get("type") == "local_error":
                        messages.append(str(msg["error"]))
                raise ValueError("\n".join(messages) or result.stderr.strip() or "Sequence validation failed")
            fd, name = tempfile.mkstemp(prefix=".local-sequence-", suffix=".tmp", dir=path.parent)
            scratch = Path(name)
            try:
                with os.fdopen(fd, "wb") as file:
                    file.write(draft.encode("utf-8"))
                    file.flush()
                    os.fsync(file.fileno())
                if (path.is_symlink() or path.read_bytes() != old
                        or self._sequence_graph(self.path.read_bytes())["revision"] != graph["revision"]):
                    raise Conflict("A YAML file changed while validating. Reload before editing.")
                os.chmod(scratch, stat.S_IMODE(path.stat().st_mode))
                os.replace(scratch, path)
            finally:
                scratch.unlink(missing_ok=True)
            return self.current()

    def current(self):
        with self.lock:
            raw = self.path.read_bytes()
            if len(raw) > MAX_PAYLOAD:
                raise ValueError("Procedure YAML is too large for the visual editor")
            text = raw.decode("utf-8-sig")
            doc = plain_yaml(yaml_reader().load(text))
            if not isinstance(doc, dict):
                raise ValueError("Expected a procedure YAML mapping")
            files, symbols = [], {}
            for directory, names, filenames in os.walk(self.path.parent, followlinks=False):
                names[:] = sorted(name for name in names if not name.startswith(".") and name not in
                                  ("venv", "__pycache__", "node_modules", "target", "local-results", "reports"))
                for name in sorted(filenames):
                    file = Path(directory) / name
                    if file.is_symlink() or file.suffix not in (".yaml", ".yml", ".py"):
                        continue
                    relative = file.relative_to(self.path.parent).as_posix()
                    files.append(relative)
                    if file.suffix == ".py":
                        try:
                            symbols[relative] = python_symbols(file)
                        except (OSError, SyntaxError, UnicodeError):
                            symbols[relative] = {"functions": [], "classes": []}
                    if len(files) >= PY_SCAN_LIMIT:
                        break
                if len(files) >= PY_SCAN_LIMIT:
                    break
            return dict(yaml=text, document=doc, revision=hashlib.sha256(raw).hexdigest(),
                        filename=self.path.name, files=files, symbols=symbols, sequences=self._sequence_graph(raw))

    def save(self, payload, save=True):
        with self.lock:
            if save and self.debugger and self.debugger.busy:
                raise Conflict("Disconnect the plug debugger before editing the procedure")
            if self.child is not None and save:
                raise Conflict("A test is running. Stop it before editing the procedure.")
            before = self.path.read_bytes()
            if payload.get("revision") != hashlib.sha256(before).hexdigest():
                raise Conflict("Procedure changed. Reload it before saving.")
            if "yaml" in payload:
                text = payload["yaml"]
                if not isinstance(text, str):
                    raise ValueError("Expected YAML text")
                if not isinstance(yaml_reader().load(text), dict):
                    raise ValueError("Expected a procedure YAML mapping")
                plain_yaml(yaml_reader().load(text))
            else:
                document = payload.get("document")
                if not isinstance(document, dict):
                    raise ValueError("Expected procedure document")
                reader = yaml_reader()
                node = rewrite(reader.load(before.decode("utf-8-sig")), document)
                buf = io.StringIO()
                reader.dump(node, buf)
                text = buf.getvalue()
            fd, name = tempfile.mkstemp(prefix=".local-validate-", suffix=".yaml", dir=self.path.parent)
            scratch = Path(name)
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(text.encode("utf-8"))
                    f.flush()
                    os.fsync(f.fileno())
                result = subprocess.run([str(self.runner),"validate",str(scratch)], capture_output=True,
                                        text=True, encoding="utf-8", timeout=25, cwd=self.path.parent)
                if result.returncode:
                    events = []
                    for line in result.stdout.splitlines():
                        try:
                            events.append(json.loads(line))
                        except ValueError:
                            pass
                    error = next((e.get("error") for e in events if e.get("type")=="local_error"),None)
                    raise ValueError(error or result.stderr.strip() or "Validation failed")
                if not save:
                    return {"valid": True}
                if self.path.read_bytes() != before:
                    raise Conflict("Procedure changed while validating. Reload it before saving.")
                os.chmod(scratch, stat.S_IMODE(self.path.stat().st_mode))
                os.replace(scratch, self.path)
                return self.current()
            finally:
                scratch.unlink(missing_ok=True)

    def add(self, item):
        self.cursor += 1
        self.events.append((self.cursor, item))

    def phase_preview(self, payload):
        if self.operator_only:
            raise Conflict("Main phase previews are not available in operator-only mode")
        with self.lock:
            if self.child is not None:
                raise Conflict("A test is already running")
            return self._phase_preview(payload)

    def _phase_preview(self, payload):
        # Shared by the planning request and launch; caller holds self.lock.
        phase_key, phase_name = payload.get("phase_key"), payload.get("phase_name")
        target = phase_key if phase_key is not None else phase_name
        if ((phase_key is None) == (phase_name is None) or not isinstance(target, str)
                or not target.strip() or len(target) > 400 or "\x00" in target):
            raise ValueError("Provide one valid Main phase key or name")
        self._require_revision(payload)
        result = subprocess.run(
            [str(self.runner), "preview-plan", str(self.path), str(self.interpreter),
             "--phase-name" if phase_key is None else "--phase-key", target],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=25,
            cwd=self.path.parent,
        )
        scope, error = None, None
        for line in result.stdout.splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if event.get("type") == "phase_preview_scope":
                scope = event.get("scope")
            elif event.get("type") == "local_error":
                error = event.get("error")
        if result.returncode or not isinstance(scope, dict) or scope.get("mode") != "phase_preview":
            raise ValueError(error or result.stderr.strip() or "Could not plan the Main phase preview")
        self._require_revision(payload)
        return scope

    def _require_revision(self, payload):
        if payload.get("revision") != hashlib.sha256(self.path.read_bytes()).hexdigest():
            raise Conflict("Procedure changed. Reload it before previewing or starting a phase.")

    def start(self, payload=None):
        payload = {} if payload is None else payload
        with self.lock:
            if self.debugger and self.debugger.busy:
                raise Conflict("Disconnect the plug debugger before running a test")
            if self.child is not None:
                raise Conflict("A test is already running")
            partial = "phase_key" in payload or "phase_name" in payload
            if (payload and not partial) or (partial and not set(payload) <= {"phase_key","phase_name","revision","scope"}):
                raise ValueError("Invalid run options; a full run expects an empty object")
            if partial and self.operator_only:
                raise Conflict("Main phase previews are not available in operator-only mode")
            scope = self._phase_preview(payload) if partial else None
            if scope is not None and payload.get("scope") != scope:
                raise Conflict("The phase scope changed. Review the preview before starting.")
            self.report = None
            self.events.clear()
            self.generation += 1
            self.run_scope = scope
            args = [str(self.runner),"run",str(self.path),str(self.interpreter),str(self.reports),"--interactive"]
            if scope:
                args.extend(["--phase-key", scope["phase_key"]])
            child = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True, encoding="utf-8",errors="replace")
            self.child = child
            mode = "phase_preview" if scope else "full"
            self.add({"type":"local_start","generation":self.generation,
                      "mode":mode,"phase_key":scope["phase_key"] if scope else None})
            threading.Thread(target=self.consume, args=(child,), daemon=True).start()
            return {"ok": True, "generation": self.generation, "mode": mode, "scope": scope}

    def consume(self, child):
        try:
            for line in child.stdout:
                try:
                    item = json.loads(line)
                except ValueError:
                    item = {"type":"diagnostic","message":line.strip()[:10000]}
                if not isinstance(item, dict):
                    continue
                with self.lock:
                    if item.get("type")=="local_run":
                        self.report = item.get("report")
                    self.add(item)
        finally:
            code = child.wait()
            child.stdout.close()
            with self.lock:
                child.stdin.close()
                self.add({"type":"process_end","code":code})
                self.child = None

    def respond(self, item):
        if not isinstance(item,dict) or item.get("type") not in ("respond","press","stop"):
            raise ValueError("Invalid operator command")
        with self.lock:
            if self.child is None:
                raise Conflict("No active test")
            try:
                self.child.stdin.write(json.dumps(item, ensure_ascii=False,allow_nan=False)+"\n")
                self.child.stdin.flush()
            except (OSError, ValueError) as exc:
                raise Conflict("Operator run has already stopped") from exc
            return {"ok":True}

    def status(self, after):
        with self.lock:
            # Keep result polling independent of the editor's AST scan.
            # Execution-only mode is intentionally stdlib-only.
            stamp = self.path.stat().st_mtime_ns
            previous, procedure = self.cached_procedure
            if stamp != previous:
                procedure = self.path.stem
                with self.path.open(encoding="utf-8-sig") as source:
                    for line in source:
                        if line.startswith("name:"):
                            procedure = line.partition(":")[2].strip().strip("\x22\x27") or procedure
                            break
                self.cached_procedure = (stamp,procedure)
            return {"procedure":procedure,"active":self.child is not None, "cursor":self.cursor,
                    "events":[item for seq,item in self.events if seq>after],"report":self.report,
                    "generation":self.generation,"scope":self.run_scope,
                    "mode":"phase_preview" if self.run_scope else "full",
                    "phase_key":self.run_scope["phase_key"] if self.run_scope else None}


class LocalServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, project, port=0):
        super().__init__(("127.0.0.1",port), Handler)
        self.project = project
        self.host = f"127.0.0.1:{self.server_port}"
        self.origin = f"http://{self.host}"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self,code,body,kind="application/json",*,studio_frame=False):
        if not isinstance(body,bytes):
            body=json.dumps(body,ensure_ascii=False,allow_nan=False).encode()
        self.send_response(code)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("X-Frame-Options","SAMEORIGIN" if studio_frame else "DENY")
        self.send_header("Referrer-Policy","no-referrer")
        ancestors = "'self'" if studio_frame else "'none'"
        self.send_header("Content-Security-Policy",f"default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors {ancestors}; object-src 'none'; base-uri 'none'; form-action 'self'")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError):
            pass

    def allowed(self,write=False):
        if self.headers.get("Host") != self.server.host:
            return False
        origin=self.headers.get("Origin")
        if origin and origin != self.server.origin:
            return False
        if write and self.headers.get("Sec-Fetch-Site") in ("cross-site","same-site"):
            return False
        return True

    def do_GET(self):
        if not self.allowed():
            return self.reply(403,{"error":"Same-origin loopback requests only"})
        p=self.server.project
        url=urlsplit(self.path)
        try:
            if url.path=="/api/run":
                return self.reply(200,p.status(max(0,int(parse_qs(url.query).get("after",["0"])[0]))))
            if url.path=="/api/procedure" and not p.operator_only:
                return self.reply(200,p.current())
            if p.debugger and url.path=="/api/debug/state":
                return self.reply(200,p.debugger.status())
            if p.debugger and url.path=="/api/debug/plugs":
                return self.reply(200,{"plugs":list(p.debugger.declared().values())})
            path=unquote(url.path)
            if path=="/":
                self.send_response(302)
                self.send_header("Location","/operator/" if p.operator_only else "/editor/")
                self.send_header("Content-Length","0")
                self.end_headers()
                return
            parts=path.strip("/").split("/")
            if len(parts) not in (1,2) or parts[0] not in ("editor","operator","debugger") or (p.operator_only and parts[0]!="operator"):
                return self.reply(404,{"error":"Not available"})
            file=parts[1] if len(parts)==2 else "index.html"
            if file in (".","..") or "\\" in file or Path(file).suffix not in WEB_TYPES:
                return self.reply(404,{"error":"Not available"})
            asset=(WEB/parts[0]/file).resolve()
            if asset.parent != (WEB/parts[0]).resolve() or not asset.is_file():
                return self.reply(404,{"error":"Not available"})
            studio_frame = (not p.operator_only and parts[0] in ("operator", "debugger") and file == "index.html"
                            and parse_qs(url.query).get("studio") == ["1"])
            return self.reply(200,asset.read_bytes(),WEB_TYPES[asset.suffix]+"; charset=utf-8",
                              studio_frame=studio_frame)
        except (OSError,ValueError,TypeError) as exc:
            return self.reply(400,{"error":str(exc)})

    def do_POST(self):
        if not self.allowed(write=True):
            return self.reply(403,{"error":"Same-origin loopback requests only"})
        p=self.server.project
        if self.headers.get_content_type()!="application/json":
            return self.reply(415,{"error":"Expected JSON"})
        paths={"/api/run":p.start,"/api/input":p.respond}
        if not p.operator_only:
            paths.update({"/api/procedure":p.save,"/api/yaml":p.save,"/api/validate":lambda x:p.save(x,False),"/api/phase-preview":p.phase_preview,
                          "/api/sequence-phase":p.edit_sequence_phase})
        if p.debugger:
            paths.update({"/api/debug/connect":p.debugger.start,"/api/debug/call":p.debugger.call,
                          "/api/debug/disconnect":p.debugger.disconnect})
        endpoint=paths.get(urlsplit(self.path).path)
        if not endpoint:
            return self.reply(404,{"error":"Not available"})
        try:
            size=int(self.headers.get("Content-Length","-1"))
            if not 0<=size<=MAX_PAYLOAD:
                return self.reply(413,{"error":"Request is too large or has invalid length"})
            data=json.loads(self.rfile.read(size))
            if not isinstance(data,dict):
                return self.reply(400,{"error":"Expected JSON object"})
            return self.reply(200,endpoint(data))
        except (Conflict,DebugConflict) as exc:
            return self.reply(409,{"error":str(exc)})
        except (OSError,ValueError,TypeError,subprocess.TimeoutExpired) as exc:
            return self.reply(400,{"error":str(exc)})
        except Exception as exc:
            # YAML parser errors need to reach the inspector instead of
            # terminating the connection without a response.
            if type(exc).__module__.startswith("ruamel.yaml"):
                return self.reply(422,{"error":str(exc)})
            return self.reply(500,{"error":"Local server could not process the request"})


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("procedure",type=Path)
    parser.add_argument("--runner",required=True,type=Path)
    parser.add_argument("--python",default=sys.executable,type=Path)
    parser.add_argument("--reports",default="local-results",type=Path)
    parser.add_argument("--port",default=0,type=int)
    parser.add_argument("--operator-only",action="store_true")
    args=parser.parse_args()
    project=Project(args.procedure.resolve(strict=True),args.runner.resolve(strict=True),
                    args.python.absolute(),args.reports.resolve(),args.operator_only)
    with LocalServer(project,args.port) as server:
        print("Local operator: "+server.origin+"/operator/",flush=True)
        if not args.operator_only:
            print("Sequence editor: "+server.origin+"/editor/",flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if project.debugger and project.debugger.busy:
                try:
                    child=project.debugger.child
                    project.debugger.disconnect({})
                    if child:
                        child.wait(timeout=30)
                except (DebugConflict,subprocess.TimeoutExpired):
                    print("Debugger cleanup could not be confirmed; check the device.",file=sys.stderr,flush=True)
            with project.lock:
                child=project.child
            if child is not None:
                try:
                    project.respond({"type":"stop"})
                    child.wait(timeout=25)
                except (Conflict,subprocess.TimeoutExpired):
                    child.terminate()


if __name__=="__main__":
    main()
