# Local UI parity baseline: TofuPilot CLI 2.17.14

Reference: official Linux CLI `2.17.14 (cec6000)`, an isolated project created
using `tofupilot init`, a simulated power supply and a local Chromium
browser. No vendor sign-in, upload, deployment, customer data or hardware
was used. The browser was limited to loopback. UI code and styling here
are independently implemented: the vendor's bundles are not part of the
distribution.

## Reference behaviors actually observed

| Surface | Scenario | Observation |
| --- | --- | --- |
| Studio home | Open known project | Layout: top toolbar/status, left groups (Plugs, Setup, Main, Teardown), main Inspector, right in-page navigation. |
| Studio project menu | Open Files | Open Procedure and Open Folder actions, Undo/Redo states and keyboard shortcuts. |
| Phase inspector | Select setup, main and teardown rows | Properties, runtime with file/function, control flow, operator UI, measurement cards. |
| Phase creation | Add to main, enter a name, confirm | Adds entry to YAML, derives key and selects new row. Ctrl+Z removes the entry. |
| Plug inspector | Select simulated PSU | Displays the configured class and its constructor's parameter in Config. |
| Phase arguments | Test a Python phase with a named optional numeric argument | The tested phase inspector did not render the argument, even after adding it to YAML. The engine did consume `with:` during local execution; adding 0.1 V yielded a 5.139 V measurement and a passed run. |
| Measurement | Inspect a numeric measurement | Name/key/unit, validators, aggregations, X/Y axes. Add validator wrote an incomplete equality rule without `expected_value` and caused the procedure loader to reject the document. |
| Studio run | Run whole project with mock PSU | Three steps ran, PASS showed with serial, next-unit/re-run controls, phase/log counters, plus a prompt to log in and link/upload. |
| Operator | Start local headless UI with scan required | Serial/part form, Start test, sound, theme, details and fullscreen controls. |
| Operator | Submit test serial to same mock flow | PASS, serial, elapsed time, 3/3 steps, explicit completion status. |

## Deliberate differences

- No cloud deploy, link, login, upload, or branding/promo controls.
- The authoring workbench can switch between Chinese and English.
- Named phase arguments may be authored in the local editor; this is not
  an assertion about the official Inspector.
- Incomplete edits remain in a draft, and structural validation protects
  the last good YAML on disk. Do not reproduce the invalid-validator bug.
- A local PASS page should report the result and local report status,
  keeping them distinct.

## Acceptance work still required

Compare advanced sequence nesting and cross-file edits, dependency/stop/retry
edge cases, multi-slot scheduling and stop state, version/manifest variants,
plug debugging, richer measurement charts, advanced operator panel layout
and interaction, keyboard/a11y behavior, attachments, and native Windows and
ARM64 Raspberry Pi deployment. Exercise PASS, FAIL, errors, timeout and
operator stop separately. A screen that looks similar is not enough: compare
the resulting YAML, observed engine events, teardown and local report in
each scenario.

## Debugging verification

Official Studio was exercised with a mock bench on a local browser: plug
selection → Run → Connect → call → Disconnect; Main phase selection →
Run → Run this phase → result. REA 7.0.0 was run in a separate workspace
on two browser-served JavaScript bundles to examine their structure.
This is a bounded static view, not original source recovery or proof that
all controls and UI states have been covered. Vendor bundles are not
included in this branch.

The local implementation passes a browser check for opening the debugger
from the editor, connecting a simulated instrument, reading 5 V and
disconnecting. A separate real service regression verifies stateful reads
and setter calls, input rejection, run exclusion and cleanup. The
single-phase preview and execution were checked for closure, no unrelated
Main phases, disabled target rejection and separate debug reports. The
current preview runs the configured slots shown in its confirmation; it
does not yet support selecting a subset of slots. See [debugger design](debugger-design.md).

## Follow-up: embedded local run console and nested sequence evidence

- In official Studio the Run pane replaces the Inspector while leaving the
  sequence sidebar accessible. When the whole project is selected the pane
  first shows the procedure selector and an explicit Run button; with a
  nested phase selected, Run opens that phase's preview instead. A full mock
  run passed all five phases, and Inspector → Run returned to that result.
- With an isolated, two-level mock sequence, official Studio expanded each
  call into its own Setup, Main and Teardown groups. The nested phase
  inspector showed the source YAML and resolved Python under the sequence's
  directory. Renaming a nested phase through its inspector changed only
  the included sequence file; the procedure bytes did not change. The
  later shared-source case below covers the first local cross-file edit.
  Nested single-phase preview is still not implemented.
- Local Studio now contains a Run console fed by the same local runner as
  the independent operator surface. Browser regression covers a full and a
  scoped run using a simulated bench, switching to the inspector and back
  without restarting, preserving a partially typed serial number across a
  language switch, a failed test result, and returning from the scoped
  result to the same inspector. In a separate browser check, the same
  two-level mock project passed locally, ran the nested Python steps and
  made no external requests. Operator-only mode cannot embed the page
  and still exposes neither editing nor debug routes.
- Remaining gaps include full nested Inspector authoring, richer plots and
  multi-slot UI behavior, plus native Windows and ARM64 Raspberry Pi
  acceptance. This is not a pixel-for-pixel or full workflow match.


## Shared-source nested authoring

A second official Chromium exercise used two explicit calls of the same
outer sequence, each pointing to the same inner YAML. Editing the inner
phase's name from the first call updated both tree labels, preserved the
explicit phase key, and left the procedure and outer YAML byte-identical.
The Inspector reported the inner YAML and owner-relative Python file.

Locally this workflow is now implemented for nested phase name and
description on project-local files. The browser regression performed the
Chinese editor flow, verified that both labels reflected the same save,
then ran the procedure to PASS with distinct `alpha/inside/read` and
`beta/inside/read` phase identities. Server tests checked stale revisions,
externally modified child YAML, rejected unowned paths, and preservation
of all files when an implicit re-key would break a dependency. This does
not imply parity for adding/reordering nested phases, their measurements or
timing settings, or for single-phase execution of a nested call.

## Embedded plug debugger

In the official local Studio, selecting a plug and clicking **Run** left
the URL unchanged and the sequence sidebar visible. After connecting the
simulated supply, clicking **Inspector** restored its properties; opening
Run again showed an idle debugger with **Connect**, not **Disconnect**.
The local layout now follows this flow. It waits for the debugger session
to end before restoring the inspector or selecting another item, and warns
if device cleanup is unconfirmed. The browser regression verifies the
sidebar, language switch, 5 V method result, reconnection, both exit paths,
and no YAML changes.
