# Capture and Inbox

Capture saves a URL as one canonical item, fetches and extracts its body locally, and leaves it in Inbox until a reading decision moves it on. A failed extraction stays visible and honest instead of producing an empty Reader. PDF capture goes through the native picker.

## Sub-features

- `capture-open` opens the capture dialog from the Capture button or the empty state.
- `capture-url` submits a URL and creates one item with an inferred or explicit content type.
- `capture-extract` moves the item from pending to succeeded or failed and exposes the failure.
- `capture-duplicate` treats a second capture of the same canonical URL as the existing item.
- `capture-retry` retries a failed extraction and replaces the version only on success.
- `capture-pdf` imports a local PDF through the native NSOpenPanel picker.

## How to get to it (user POV)

- Choose `Capture` in the left pane on any view, or press `mod+n` while not editing text.
- Choose `Add PDF` in the left pane to open the native file picker.
- Open Inbox state through the Library list. An empty library says `No items yet. Capture a URL to begin.`
- Open a failed item to read the failure and choose Retry.

## Driving it

Preconditions:

- Headless: `tools/verify/run_nsh_tests.sh` is serving `tools/verify/slice1_fixture_server.py` on `127.0.0.1:8934` with an isolated store per file.
- Packaged: a packaged `Max Reader.app` exists and the fixture server is running.

- **Dialog and submit, headless.** Run `tools/verify/run_nsh_tests.sh --only App.test`. The journey `capture dialog closes on Escape, focus returns to Capture, submit captures` in `nsh/App.test.tsx` opens the dialog (`capture-dialog`), closes it with Escape, checks focus returns, then submits and requires the captured item.
- **Capture semantics, core.** Run `tools/verify/run_nsh_tests.sh --only service.test`. `nsh/src/core/service.test.tsx` requires one path for capture, duplicate, and retry. It also requires a failed fetch to leave a listable failed item with no knowledge text, HTTP status failures to keep stable codes, a successful retry to replace the current version, and a failed duplicate capture to preserve user state with no new version.
- **Packaged capture.** Run the slice 1 cycle from the skill file with `--drive-ui --fixture-url "http://127.0.0.1:8934/article"`. The driver clicks `capture-button`, types into the `URL` text field, clicks `capture-submit-button`, and waits for the fixture text `ALPHA marker`. Rows `capture-immutable-version` and `reader-blocks` pass only with that measured UI evidence plus a verified normalized blob.
- **Native PDF picker, packaged.** Run `python3 tools/verify/pdf_picker_live.py --app "<path to Max Reader.app>"`. The driver launches the packaged clone in a scratch `HOME`, clicks `capture-pdf-button`, waits for the real NSOpenPanel titled `Open`, chooses a generated PDF through the Go to Folder sheet, and requires exactly one `paper` item with a succeeded `application/pdf` version, page 1 blocks, and the title visible in the UI. Its report lands in `<runDir>/evidence/report.json` with before and after screenshots.
- **Anomalies.** Run `python3 tools/verify/corpus_acceptance.py` for dead, restricted, missing-body, and fetch-failure captures. See [Corpus acceptance](./corpus-acceptance.md).

## Gotchas

- Capture returns before extraction finishes. Wait for the extracted text or the stored version state, never a fixed sleep.
- A restricted or missing-body capture is still a saved item. It counts in the store and shows its failure in the Reader.
- The headless suite hardcodes fixture port `8934` and serializes across worktrees. A second suite waits on the port lock instead of killing the first server.
- The packaged slice 1 driver refuses a legacy MyGo bundle. Point `--app` at the NSH bundle from `nsh package`.
- `Add PDF` on the packaged host opens a real system panel. `pdf_picker_live.py` drives it with AppleScript keystrokes. It needs the app window focused and reachable through `agent-desktop`.
