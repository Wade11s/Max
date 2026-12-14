# Notes and selections

Selecting Reader text saves the exact rune range as a passage or an Agent citation. Notes keep Markdown with revision history and typed source links to the item and the passage. A citation activates back in the Reader and paints exactly its stored range.

## Sub-features

- `selection-pointer` drags over Reader text and saves the exact rune range with no quote in the input.
- `selection-keyboard` uses keyboard select-all across blocks and saves exact emoji rune ranges.
- `selection-passage` stores a passage anchored to its block.
- `selection-citation` saves the same range as an Agent citation and activates it.
- `notes-create` creates a note from the Reader notes panel.
- `notes-link` links a note to the content and the exact passage.
- `notes-edit` saves revisions instead of overwriting history.
- `selection-agent` adds the selected text to Agent Chat. See [Agent Summary and Chat](./agent-summary-chat.md).
- `selection-highlight` and `selection-tag` and `selection-relation` inherited names from the MyGo reader. The NSH drivers do not drive separate highlight, tag-from-selection, or relation-from-selection toolbar actions. Do not claim them from the passage journey.

## How to get to it (user POV)

- Open any readable item. The Reader pane is `reader-scroll`.
- Drag over text, or select all with the keyboard, then save the selection when the save control appears (`save-selection-button`).
- Save the selection as an Agent citation with `save-agent-citation-button` where shown, then activate the citation (`agent-citation-0`).
- Open the Notes panel below the Reader text, write a title and Markdown, and save. Edit a note to add a revision.

## Driving it

Preconditions:

- Headless and macOS runs use `tools/verify/run_nsh_tests.sh` with the fixture server on `127.0.0.1:8934`.
- The packaged cycle needs the fixture server serving `tools/verify/slice1_fixture_server.py` on a reachable URL.

- **Headless selection and notes.** Run `tools/verify/run_nsh_tests.sh --only App.test`. Journeys in `nsh/App.test.tsx`: `pointer selection saves a rune range with no quote in the input`, `keyboard select-all crosses blocks and saves exact emoji rune ranges`, `saving as Agent citation persists, activates, and survives reopen`, and `Notes create, link a passage, and edit with revisions`.
- **Real host selection and notes.** Run `tools/verify/run_nsh_tests.sh --target macos --only App.macos`. Journeys `pointer drag selects in the reader surface and saves the selection`, `keyboard select-all crosses blocks and saves both paragraphs`, `Agent citation activation paints exactly its range and reveals its block`, and `slice3 Notes create, link, edit and reload from the generation store` in `nsh/.macos/App.macos.test.tsx`.
- **Packaged selection and citation.** Run the slice 1 cycle with `--drive-ui` from the skill file. The driver performs a real pointer drag on `reader-scroll`, clicks `save-selection-button`, waits for `saved-selection-0`, repeats the drag, clicks `save-agent-citation-button`, waits for `agent-citation-0`, activates it, and waits for `Showing citation:`. Rows `saved-selection` and `citation-same-rune-range` pass only when the stored passage and citation resolve to the same version, block, rune range, and quote in the normalized blob.
- **Note rules, core.** Run `tools/verify/run_nsh_tests.sh --only reading-notes`. `notes create, edit with revision conflicts, and link by exact passage coordinates` in `nsh/src/core/reading-notes.test.tsx` pins revisions and links. `notes snapshot bounds notes at 50 and links at 200 with hasMore flags` pins the snapshot limits.

## Gotchas

- Rune ranges are unicode scalar offsets in the normalized blob. Compare against the blob text, not UTF-16 code units and not the rendered paragraph string.
- Saving a note from a selection also writes a passage row for the quoted source. Count it.
- The packaged drag is tuned to the Reader geometry in `nsh_slice1.py` (`reader-scroll` bounds, 672pt content column). A layout change can break the drag before it breaks selection saving. Check the failure screenshot first.
- A selection with no `save-selection-button` means the drag never formed a selection. Fix the drag or the window focus. Do not record the row with `record-ui` without the measured drag.
- Editing a note creates a revision. Stale revision saves conflict instead of overwriting.
