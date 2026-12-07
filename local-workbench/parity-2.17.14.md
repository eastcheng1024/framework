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
