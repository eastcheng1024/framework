"""Entry point shipped with the portable Windows development bundle."""
from pathlib import Path
import sys
from threading import Thread
import webbrowser

from web_server import LocalServer, Project


def main():
    root = Path(__file__).resolve().parent
    procedure = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "local-workbench/example/procedure.yaml"
    runner = root / "bin/tofupilot-local.exe"
    project = Project(procedure.resolve(strict=True), runner, Path(sys.executable), root / "local-results", False)
    with LocalServer(project) as server:
        url = server.origin+"/editor/"
        print("Sequence editor: "+url, flush=True)
        Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if project.debugger and project.debugger.busy:
                child = project.debugger.child
                project.debugger.disconnect({})
                if child:
                    child.wait(timeout=30)
            if project.child is not None:
                child = project.child
                project.respond({"type":"stop"})
                child.wait(timeout=30)


if __name__ == "__main__":
    main()
