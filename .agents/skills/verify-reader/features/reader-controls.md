# Reader controls

The Reader shows the normalized local text of one item and records the reading decision in place. Opening marks the item Reading once. Finish, reopen, archive, shortlist, plan, and triage change state without rewriting the extracted text.

## Sub-features

- `reader-open` opens an item and records exactly one reading transition.
- `reader-finish` records Finished with Read or Finished with Skimmed.
- `reader-reopen` clears the current completion and returns the item to Reading.
- `reader-archive` archives and unarchives without changing the reading decision.
- `reader-shortlist` toggles the Shortlist mark without changing the reading state.
- `reader-plan` plans an item and `reader-triage` clears a planned item from Today.
- `reader-pending` and `reader-failed` show extraction state and Retry instead of an empty body.

## How to get to it (user POV)

- Choose an item in the Library list, Today, Timeline, or a note source to open it in the Reader.
- Use the reading controls under the Reader title. The control set changes when the item is finished.
- Choose `Open in Reader` from the Details pane for the selected item.

## Driving it

Preconditions:

- The headless or macOS suite is running through `tools/verify/run_nsh_tests.sh` with the fixture server on `127.0.0.1:8934`.

- **Headless controls.** Run `tools/verify/run_nsh_tests.sh --only App.test`. The journey `reading controls send finish, reopen, archive, shortlist, plan and triage` in `nsh/App.test.tsx` clicks each control and requires the stored state after each one. The journey `boot and snapshot refresh send no open; explicit selection sends exactly one` guards the open-once rule.
- **Real host controls.** Run `tools/verify/run_nsh_tests.sh --target macos --only App.macos`. The journeys `slice2 reading controls finish, reopen, archive, shortlist and plan persist` and `slice2 Triage clears a planned reading item` in `nsh/.macos/App.macos.test.tsx` run the same controls against the native host.
- **Transition journal, core.** Run `tools/verify/run_nsh_tests.sh --only reading-notes`. `nsh/src/core/reading-notes.test.tsx` requires every reading transition to update the item and append exactly one event.
- **Open and finish, core.** Run `tools/verify/run_nsh_tests.sh --only service.test`. `open records one reading transition and finish appends a second` in `nsh/src/core/service.test.tsx` pins the event count at the store level.

There is no packaged driver for finish, archive, or shortlist clicks. The packaged slice 1 cycle proves capture, Reader blocks, selection, citation, and reopen persistence. It does not prove the reading controls. A packaged control claim needs a manual pass in `cd nsh && nsh run` or a new driver journey. Say so in the report instead of borrowing the headless result.

## Gotchas

- Opening an item is a mutation. It changes unread to reading and appends one event. Opening again appends nothing.
- Finish read and Finish skimmed replace the current completion. Reopen clears only the current completion. The event history keeps both.
- Archive does not finish an item and does not change its completion. Archive and Undo do not clear a Shortlist mark.
- A failed extraction has no readable block text. The failure state carries the Retry control.
- The PDF reader has page markers. Its extraction is proven by `pdf_picker_live.py` and `nsh/src/core/service.test.tsx`, not by the packaged slice 1 cycle.
