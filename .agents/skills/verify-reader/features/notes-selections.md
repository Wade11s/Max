# Notes and selections

Notes keep durable Markdown with revision history and typed source links. Selecting reader text opens a toolbar that saves the exact quote as a passage, a highlight, a tag assignment, a note with a source link, or a relation to another item.

## Sub-features

- `notes-create` creates a note from the Reader notes panel, titled and in Markdown.
- `notes-list` lists notes globally and per item.
- `notes-edit` saves revisions instead of overwriting history.
- `selection-passage` saves the exact selected quote as a passage.
- `selection-highlight` saves the same quote as a highlight.
- `selection-note` creates a note linked to the content and the passage.
- `selection-source` opens the cited passage back in the Reader and marks the block.
- `selection-tag` assigns a human tag to a saved passage. The tag must exist first.
- `selection-relation` links the selection to another item with a type and rationale.
- `selection-agent` adds the selected text to Agent Chat. See [Agent Summary and Chat](./agent-summary-chat.md).

## How to get to it (user POV)

- Open any readable item and scroll to the `Notes` panel below the text.
- Type a title and Markdown in `New note title` and `New note markdown`, then choose `Add note`.
- Select text in the reading column. The selection toolbar appears with `Save Passage`, `Highlight`, `Tag`, `Note`, `Ask Agent`, and `Relation`.
- Choose `Note`, fill `Selection note title` and `Selection note markdown`, then choose `Save note`.
- Choose `Notes` in the left navigation to see every note.
- Choose a note in the list, then choose `Open passage` or `Open item` under its sources.

## Driving it with reader_verify.py

Preconditions:

- A fresh run from the baseline in [the map index](./README.md).
- `doctor` returns `ok: true` and `content_items = 0`.
- The selected phrase exists verbatim in `scripts/reader-e2e/fixtures/blog.html`.

- **Run the mapped journey.** Run `python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature notes-selections`. Exit `0`, fourteen checks pass, and two screenshots are written under `$RUN_DIR/evidence/notes-selections/`.
- **Create a plain note.** The driver captures `blog.html`, opens it from Inbox, fills `.notes-panel [aria-label='New note title']` with `Quiet machine note` and `.notes-panel [aria-label='New note markdown']` with a sentence, then clicks the `Add note` button. `ReadingService.ListNotes` must return the note with `revision: 1`.
- **Save a passage.** It selects the phrase `Capture should be boring` inside a `[data-block-id]` paragraph and dispatches `mouseup`, waits for `.selection-toolbar`, captures `01-selection-toolbar.png`, and clicks `Save Passage`. `ReadingService.ListSelections` must return a passage whose `quote` equals the selected phrase.
- **Save a highlight.** It selects `Duplicates are a product decision`, opens the toolbar, and clicks `Highlight`. The selections must include a highlight.
- **Create a note from a selection.** It selects `Retry creates a new immutable attempt`, clicks `Note`, fills `[aria-label='Selection note title']` and `[aria-label='Selection note markdown']`, and clicks `Save note`. The note must have exactly two typed sources, `content` and `passage`, and the passage source must carry a `blockId` and the quote.
- **Open the cited passage.** It opens `#/notes`, requires both notes in `.note-list`, clicks the `Retry note` `.note-item`, clicks `[data-action='open-source-passage']`, and requires the route `#/item/<blog-id>`. The block with `[data-cited="true"]` must contain the original phrase. `02-notes-source.png` records it.
- **Check the persisted side effects.** Read-only SQLite must show two notes, two passages (the saved one and the note's source passage), one highlight, and two note links.
- **Prove the evidence survives teardown.** Run `cleanup`, then `evidence`.

## Gotchas

- A selection toolbar appears only after a real selection and `mouseup` inside `.reading-column`. Setting a DOM range without the event leaves the toolbar closed, which is why the harness dispatches `mouseup` on the block.
- The harness selects the first text node of the first block containing the phrase. A block split into inline elements needs a different selection helper.
- Saving a note from a selection also writes a passage row for the quoted source. Count it.
- A note created in the Reader belongs to that item. The global Notes view lists it, and `Open item` returns to the content.
- Notes are append-only. Editing produces a revision, and the revision list stays available under the editor.
- Tags must exist before the toolbar can assign one. The tag manager is on Library and the Reader.
- `Ask Agent` is disabled before the Agent phase. Do not treat its disabled state as a defect.
- The relation form needs at least two readable items. The target list excludes the current item.
