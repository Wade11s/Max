# Reader controls

The Reader shows the normalized local text of one item and records the reading decision in place. Opening marks the item Reading, the controls record progress and completion, and Archive and Undo are reversible from a toast.

## Sub-features

- `reader-open` opens an item from Inbox, Library, Today, or a note's source link and marks an unread item Reading.
- `reader-progress` records 25%, 50%, or 75%.
- `reader-finish` records Finished with Read or Finished with Skimmed.
- `reader-reopen` clears the current completion and returns the item to Reading.
- `reader-archive` archives and unarchives without changing the reading decision.
- `reader-shortlist` toggles the Shortlist mark without changing the reading state.
- `reader-pending` and `reader-failed` show extraction state and the Retry control instead of an empty body.

## How to get to it (user POV)

- Choose `Read` on an Inbox row, a Library card, or a Today row.
- Double-click a row or card, or focus it and press Enter.
- Choose `Read` in the Today row actions.
- Choose `Open passage`, `Open item`, or a relation target from a note or the Reader knowledge panel.
- Choose `Reader` in the left navigation after selecting an item.
- Use the controls under the Reader title. The control set changes when the item is finished.

## Driving it with reader_verify.py

Preconditions:

- A fresh run from the baseline in [the map index](./README.md).
- `doctor` returns `ok: true` and `content_items = 0`.
- The local fixture server is started by the drive command. Its URL is not fixed.

- **Run the mapped journey.** Run `python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature reader-controls`. Exit `0`, eighteen checks pass, and three screenshots are written under `$RUN_DIR/evidence/reader-controls/`.
- **Capture and open.** The driver captures the fixture `blog.html`, opens `#/inbox`, clicks `.reading-row[data-item-id='<id>'] .row-open`, and waits for `.reading-column`. It then requires `ReaderService.GetItem` to report `readingState: "reading"` and the phrase `Capture should be boring` in `.reading-column`. `01-reader-open.png` records the reader.
- **Record progress.** It clicks `[data-action='progress-50']` and requires `progressBps = 5000` and `50%` in `.progress-label`.
- **Finish read.** It clicks `[data-action='finish-read']` and requires `readingState: "finished"` with `completion: "read"` and `Finished` in `.reading-state-line`. `02-reader-finished.png` records the finished controls.
- **Reopen.** It clicks `[data-action='reopen']` and requires `readingState: "reading"` with an empty completion.
- **Finish skimmed.** It clicks `[data-action='finish-skimmed']` and requires `completion: "skimmed"`.
- **Archive and undo.** It clicks `[data-action='archive']`, requires `archived: true` and an unchanged completion, waits for `.toast-undo`, captures `03-reader-archived.png`, clicks the toast, and requires `archived: false` again.
- **Check the persisted side effects.** Read-only SQLite must show one `content_items` row with `reading_state = finished`, `completion_kind = skimmed`, and a null `archived_at_ms`, plus a reading event trail of at least six rows.
- **Prove the evidence survives teardown.** Run `cleanup`, then `evidence`. Exit `0` both times.

Shortlist is not exercised by this journey. It is exercised by the Today journey from the Library detail panel. A dedicated shortlist proof from the Reader uses `[data-action='shortlist']` and requires `shortlisted` to flip while `readingState` stays unchanged.

## Gotchas

- Opening an item is a mutation. It changes `unread` to `reading` and appends an open event.
- The progress buttons disappear after Finish. Reopen restores the unfinished controls but does not reset the recorded progress.
- Finish read and Finish skimmed replace the current completion. Reopen clears only the current completion, and the history keeps both finish events.
- Archive does not finish an item and does not change its completion. Archive and Undo also do not clear a Shortlist mark.
- The Undo toast is short-lived. Click `.toast-undo` immediately, or call `ReaderService.ArchiveItem` to restore after it disappears.
- A failed extraction has no `.reading-column`. The failure state is `.reader-status.failure`, with `.failure-code` text such as `restricted` or `missing_body`.
- The PDF reader has page markers and `Load more of this item`. Its extraction is covered by `scripts/reader-e2e/drive.py --pdf`.
