# TofuPilot local workbench

This branch adds an independent local execution host and two desktop entry points.
It does not modify or redistribute the vendor Studio / CLI. The framework's
default Cargo feature set still embeds the original runtimes. The local
operator distribution must use the new executable built with `local-only`.

## Build the engine host

From the repository root, with Rust/Cargo installed:

```sh
cargo build --locked --release --features local-only --bin tofupilot-local
```

The executable is `target/release/tofupilot-local.exe` on Windows and
`target/release/tofupilot-local` on Linux. Build separately for each OS/CPU
architecture. The runtime does not provision Python: use a preinstalled
Python interpreter or a prepared virtual environment for the procedure.
Only the legacy Tk applications require Python with Tk. The browser interfaces
use the local server described below.

## Local browser interfaces (development)

This version adds an independent web workbench for development and a separate
local operator surface. See the [reference comparison](parity-2.17.14.md)
for observed vendor behavior and remaining parity work.

Windows developer setup (run from the repo root, PowerShell). Build both
executables: the Plug debugger needs `tofupilot-plug-debug.exe` next to the
local runner.

```powershell
cargo build --locked --release --features local-only --bin tofupilot-local --bin tofupilot-plug-debug
py -m pip install -r local-workbench/requirements-editor.txt
py local-workbench/web_server.py --runner target/release/tofupilot-local.exe local-workbench/example/procedure.yaml
```

Open the printed editor URL on the same computer. The server is bound to
loopback and serves only bundled assets; the editor validates candidate YAML
before saving. The browser passes typed controls as JSON rather than executing
the project's Python just to list functions. Use the designated test Run action
only with trusted project code.
The **Run** tab opens the local test console without leaving the editor.
Switch back to **Inspector** without interrupting a run or losing the current
scan form; **Run** returns to the existing session. The console uses the
editor's language and theme. The standalone operator URL does not depend on
Studio and is still the deployment entry point.

For a project-local `uses:` call, expand its sequence under the caller and
select a nested phase to edit its **Name** or **Description**. The dialog
shows the source path and warns that every caller shares the edit. The whole
procedure is validated against the draft before only the owning YAML is
replaced. This requires rebuilding `tofupilot-local` after updating the
source. Python-package sequences and linked/out-of-project source files are
not editable here. Nested phase trial runs and other nested Inspector fields
are not yet implemented.

For operator-only Web distribution, keep `web_server.py`, its imported local
Python modules (including `plug_debug.py`), the `web/operator` assets and the
local runner. Leave out `web/editor`, `web/debugger`, the plug debugger
executable and authoring-only dependencies. Launch with `--operator-only`
and open the printed operator URL. Only operator endpoints and assets are
exposed in that mode:

```sh
python3 local-workbench/web_server.py --operator-only \
  --runner target/release/tofupilot-local \
  --reports ./local-results local-workbench/example/procedure.yaml
```

The Tk UIs below remain as earlier standalone alternatives.

## Windows development editor

Use an installed Python 3.10+ with Tk. PowerShell:

```powershell
py -m pip install -r local-workbench/requirements-editor.txt
py local-workbench/editor.py --runner target/release/tofupilot-local.exe local-workbench/example/procedure.yaml
```

Use the language selector in the top right. Switching languages updates
the interface in place, does not alter YAML or staged form text, and is
remembered in the current developer's home directory. The tree shows
Setup / Main / Teardown. In the inspector, name and Python reference
have dedicated fields. The measurements dialog edits names, keys, units and
validator lists; other fields can be edited in the phase YAML inspector. Save checks the candidate with the Rust loader
before replacing the original, retains YAML comments and unknown fields
where the round-trip parser preserves them, and refuses to overwrite an
externally changed file. Explicit step keys are recommended when other
steps depend on them.

This first editor supports phase editing and local sequence references.
It is not a drop-in replacement for every official Studio panel. It does
not edit imported sequences in place from the caller's tree; open the
source separately. Validation uses the engine's filesystem locator
(package-based `uses:` require the project runtime and are not validated
by the current editor).

## Local operator

Linux example, from the repository root, after installing Python and Tk
(e.g. `python3-tk` on Debian):

```sh
python3 local-workbench/operator_tk.py \
  --runner target/release/tofupilot-local \
  --reports ./local-results \
  local-workbench/example/procedure.yaml
```

Enter e.g. `DEMO-001`, then Continue. A separate run directory holds
`events.ndjson` and attachments. The screen shows test outcome and local
report status separately; the next run starts a fresh engine process.
Use the launcher’s `--python /absolute/path/to/venv/bin/python` if the
procedure needs additional packages. Only run trusted procedures: the
framework deliberately executes their Python code and shell phases with
the operator process's permissions.

The current UI supports standard operator prompts and live log/measurement
events. It uses native widgets, not the original HTML panel renderer; rich
images, panel layout, and live updates to all input properties do not
yet have Studio parity. Validate the UI features used by a procedure before
connecting production equipment.

### Distribution boundary

For the operator distribution include the local-only binary, `operator_tk.py`,
the procedure and its approved dependencies, and required license notices.
Do not ship the official CLI, developer editor, or source checkout as the
operator build. The embedded worker/plug scripts in this build omit the
dashboard API client; requesting the reserved dashboard parameter fails
locally. There is no account, deployment, remote-control, upload queue or
update subsystem in the local host. Procedures and their packages are
separate code and must be reviewed independently for network activity.
The engine still uses local worker transport; removing network libraries
indiscriminately would break local execution.

## Verification

```sh
cargo build --locked --features local-only --bin tofupilot-local
python3 -m pip install -r local-workbench/requirements-editor.txt
TP_LOCAL_RUNNER=target/debug/tofupilot-local python3 -m unittest discover -s local-workbench -v
```

The integration tests drive the real executable and worker with the
bundled mock procedure. The standalone upstream checkout omits some unit
test modules and a shared UI fixture from its parent repository, so
upstream `cargo test --lib` is not a reliable test entry point here;
the workbench regressions run separately.

For the browser regression, install the Playwright Python test dependency and
set `TP_BROWSER` to a Chromium/Chrome executable. With that and
`TP_LOCAL_RUNNER` set, the same test command also exercises real editor edits,
bilingual switching, YAML save, the operator's serial form and an actual
engine FAIL from the edited numeric validator. No dashboard is involved.

### Development-only debugging

Build the two local binaries for development (Windows produces `.exe` files):

```sh
cargo build --locked --release --features local-only --bin tofupilot-local --bin tofupilot-plug-debug
```

- In the editor, choose a **Main** phase and select **Run this phase**. Review
  its setup, dependency closure, target, teardown, and configured slots before
  starting. The operator surface labels it a debug run and the reports live
  under `phase-previews/`. This is not an isolated raw Python function call.
- A plug with an explicit YAML key has a **Plug debugger** action. Connect
  opens one real, persistent plug instance. The debugger stays in the right-hand
  pane with the sequence overview visible. Returning to Inspector or choosing
  a different item first disconnects the plug. Inspect the methods, enter typed
  arguments, and call them. Disconnect ends the session. A procedure cannot
  run while the debugger owns the instrument. A response timeout or process
  exit does not itself guarantee hardware is safe.
- Do not ship the debugger binary or debugger assets to production. Operator-only
  mode refuses these UI/API routes. Continue to run only trusted local Python.

Reference and caveats: [debugger design](debugger-design.md).
