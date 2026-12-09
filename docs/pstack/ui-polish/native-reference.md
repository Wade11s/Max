# macOS native reference: Mail, Notes, Reminders

Probe: `osascript tools/ui-audit/native.applescript` (read-only. It presses Down, Down, Up in the frontmost list and reads the accessibility tree and the Edit menu. It creates nothing). Raw output: `.scratch/ui-polish/native.log`. macOS on this host, 2026-12-09. These notes record behavior only, not visuals.

| App | List role | Arrow keys | Selected rows after each key | Edit menu, first items |
| --- | --- | --- | --- | --- |
| Mail | `AXTable` | Down, Down, Up | 1, 1, 1 | Undo, Redo |
| Reminders | `AXOutline` | Down, Down, Up | 1, 1, 1 | Undo, Redo |
| Notes | 2 outlines, 2 tables | not recorded | not recorded | Undo, Redo |

Notes: the key step printed nothing. The probe hides errors from that step, so why focus was not in a list was not recorded.

## What this means for Max Reader

- List keyboard movement: in both apps the probe recorded, focus stays on the list container, and the arrow keys move a single selection. Max's rows are each a tab stop (`role=button`, `tabIndex=0`) with no arrow-key movement, so a 25-row Library costs 25 Tab presses. Adding arrow keys to the list changes how the list is operated, so it is a B-class item and needs the operator's decision.
- Undo: every app puts Undo first in the Edit menu, on Cmd-Z. Max's Undo lives only in a 6-second toast. Keeping the toast and adding Cmd-Z for the last reversible action is the native pattern. That is a new shortcut, so it is out of scope for this run and is listed as a follow-up.
- Sidebar selection: not probed beyond the list. The sidebars use the same outline role.
