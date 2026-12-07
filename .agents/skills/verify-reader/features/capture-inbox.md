# Capture and Inbox

Capture saves a URL as one canonical item, fetches and extracts its body locally, and leaves it in Inbox until a reading decision moves it on. A failed extraction stays visible and honest instead of producing an empty Reader.

## Sub-features

- `capture-open` opens the capture dialog from the top bar or the Inbox empty state.
- `capture-url` submits a URL with Auto or an explicit content type and creates one Inbox item.
- `capture-extract` moves the item from pending to succeeded or failed and exposes the failure code.
- `capture-duplicate` treats a second capture of the same canonical URL as the existing item.
- `capture-pdf` imports a local PDF through the native file picker. The scripted driver does not cover this path.

## How to get to it (user POV)

- Choose `Capture` in the top bar on any view.
- Press `⌘N` while the app has focus.
- Choose `Capture your first item` or `Capture something to read` from an empty Inbox, Library, or Today state.
- Open Inbox from the left navigation to see captured items.
- Open a failed item from Inbox or Library to read the failure message and the Retry control.

## Driving it with reader_verify.py

Preconditions:

- A fresh run from the baseline in [the map index](./README.md).
- `python3 tools/verify/reader_verify.py doctor --run-dir "$RUN_DIR"` returns `ok: true`.
- No item exists in the run, so `.reading-row` and `.item-card` are empty.

- **Run the mapped journey.** Run `python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature capture-inbox`. Exit `0`, thirteen checks pass, and four screenshots are written under `$RUN_DIR/evidence/capture-inbox/`.
- **Prove the empty start.** The driver opens `#/inbox` and requires the empty state text `Nothing waiting here yet`. The screenshot `01-empty-inbox.png` records it.
- **Open the dialog.** It clicks `.capture-button` and requires `.capture-dialog[open]`. The dialog exposes `.field input`, `.field select`, `.capture-form`, and the local-only hint. `02-capture-dialog.png` records it. It closes the dialog with `[aria-label='Close capture']`, not by calling `dialog.close()`.
- **Capture a fixture page.** It fills `.capture-dialog .field input` with the local fixture URL for `scripts/reader-e2e/fixtures/blog.html`, leaves the type on Auto, and submits `.capture-form`. It then reads `ReaderService.ListInbox` for the canonical URL and polls `ReaderService.GetItem` until `extractionState` is not `pending`.
- **Require the extraction.** The blog item must be `succeeded`, Auto must infer type `blog`, and the title must be nonempty. It opens `#/inbox`, waits for `.reading-row .row-title` to equal the extracted title, and requires the row not to say `Extracting`. `03-inbox-row.png` records the row.
- **Recapture the same URL.** It repeats the dialog submission. The toast must say `Already in your library`, and `ListInbox` must still return the same item id.
- **Prove an honest failure.** It captures the fixture `/restricted` page, which returns HTTP 403. The item must end `failed` with `failureCode` `restricted`. It opens `#/item/<id>` and requires `Extraction failed` in `.reader-status.failure`. `04-restricted-reader.png` records it.
- **Check the persisted side effects.** A read-only SQLite query must show `content_items = 2` and `content_versions = 2`.
- **Prove the evidence survives teardown.** Run `cleanup`, then `evidence`. The screenshots and facts must still verify.

## Gotchas

- The frontend must be built before the Go binary. `build` does both. A binary built without `bun run build:web` embeds an empty `frontend/dist` and never reports ready.
- Capture returns before extraction finishes. Wait on `ReaderService.GetItem` or `.row-title`, never a fixed sleep.
- The duplicate toast lasts about four seconds. Read it before waiting on anything slower.
- A restricted or missing-body capture is still a saved item. It appears in Inbox and counts in `content_items`.
- The fixture server URL includes an ephemeral port and changes on every drive. Do not paste a URL from one run into another check.
- Closing the dialog with `document.querySelector('.capture-dialog').close()` leaves React's open state set and the next `.capture-button` click does nothing. Use the Close or Cancel control.
- `Choose PDF…` opens a native file picker that the automation socket does not drive here. PDF extraction is covered by `scripts/reader-e2e/drive.py --pdf <path>` and `ReaderService.ImportPDFPath`.
