# Corpus acceptance

Packaged-app acceptance for the initial version. The journey starts on an empty data directory, imports the independently collected 20-item corpus twice, runs all six anomaly paths, and proves the reading, Timeline, Today, Tag provenance, citation, Relation, theme, keyboard, and mixed-language behavior that the packaged bundle must keep.

## Sub-features

- `first-launch-empty` proves a normal launch creates an empty database with no corpus import.
- `corpus-import` captures all 20 corpus items through the real dialog and checks five per content type and one succeeded version each.
- `corpus-import-twice` repeats the full import and checks no duplicate items, versions, or assignments and preserved reading state.
- `anomaly-duplicate` captures the alias URL and resolves it to the canonical item.
- `anomaly-dead-link` captures a deleted page and records `not_found` with no knowledge.
- `anomaly-restricted` captures an access-restricted page and records `restricted` with no knowledge.
- `anomaly-missing-body` captures a 200 page with no article and records `missing_body`.
- `anomaly-long` checks the NIST report keeps more than 100,000 normalized bytes.
- `anomaly-prompt-injection` captures the recorded NCSC case, keeps the instruction as data, and proves Summary stays structured and cited.
- `reading-history` records Read then Skimmed, reopens both times, and checks the event trail and weekly review keep both completions.
- `today-without-agent` checks Continue Reading and Shortlist entries before any Agent task.
- `timeline-counts` checks acquisition totals and completion history.
- `human-tag` creates, assigns, and renames a Tag through the UI and checks human provenance and the retained alias.
- `pdfium` imports a real PDF and checks PDFium text reaches Reader.
- `corpus-relation` runs relation discovery on a corpus pair and checks direction, versions, provenance, and both-side citations.
- `theme-light-dark` toggles the macOS appearance and checks both rendered surfaces, then restores the system setting.
- `keyboard` checks Command-N capture and Enter-to-open from a focused Library card.
- `mixed-language` saves a Chinese and English note and checks the window does not overflow horizontally.

## How to get to it (user POV)

- Launch the packaged app with a fresh data directory. Open Inbox, Today, and Library before importing anything.
- Use Capture on each corpus URL. The type selector sets Blog, X Post, Tech Report, or Paper.
- Repeat every capture. The app reports the existing item and keeps one canonical record.
- Use Capture for the alias, dead, restricted, missing-body, injection, and PDF cases.
- Open an item, use Finish read, Reopen, Finish skimmed, and Reopen again. Open Today and Timeline.
- Open Library, Manage tags, create a tag, assign it from the detail panel, rename it, and close the manager with Escape.
- With the Agent enabled, run Summary on the injection item and Find connections on the tagged corpus pair.
- Switch the macOS appearance through System Settings and return to the same window.
- Press Command-N, Escape or Close the capture dialog, focus a Library card, and press Enter.
- Add a note with Chinese and English text in Reader.

## Driving it with reader_verify.py

Preconditions: `bun install --frozen-lockfile` has run once; `python3 tools/corpus/collect.py` has populated `.cache/corpus` with 20 fetched items and the NCSC case; `python3 tools/verify/reader_verify.py package` has built the debug bundle; the run is fresh.

```sh
python3 tools/verify/reader_verify.py launch \
  --app "build/package/darwin-arm64/Max Reader.app" --run-id corpus-acceptance-1
RUN_DIR=/private/tmp/max-reader-verify/runs/corpus-acceptance-1
python3 tools/verify/reader_verify.py doctor --run-dir "$RUN_DIR"
python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" \
  --feature corpus-acceptance --timeout 900
```

The drive starts a local corpus server. `/item/<id>` serves the collected text as an HTML article. `/case/duplicate` redirects to the Ink canonical item, `/case/dead` returns 404, `/case/restricted` returns 403 with a premium marker, `/case/missing` returns 200 without an article, and `/case/injection` serves the recorded NCSC case.

- **Empty first launch.** Inbox shows `Nothing waiting here yet`, Today has no entries, and read-only SQLite shows 0 `content_items`, versions, assignments, and tasks.
- **Import once.** Capture all 20 in manifest order with explicit types. Expect 20 succeeded items, five per type, and a title on each. The NIST version must exceed 100,000 normalized bytes.
- **Human Tag.** In Library open Manage tags, type `corpus acceptance`, click Create tag. Assign it from `select[aria-label='Add tag']`. The chip shows the name and SQLite stores origin `human`. Rename it to `corpus reading`; the id is unchanged and `tag_aliases` grows.
- **Today before Agent.** Shortlist one item, open another from Inbox, then check `ReadingService.Today` has sources `continue` and `shortlist`, no recommendations, and `agent_tasks` is still 0.
- **Reading history.** In Reader click Finish read, Reopen, Finish skimmed, Reopen. Expect at least six reading events and `ReadingService.Review` with both finished and skimmed counts.
- **Import twice.** Capture all 20 again. The first repeat shows `Already in your library`. Counts stay 20 items and 20 versions, assignments stay unchanged, and the open item stays `reading`.
- **Anomalies.** Expect the alias to resolve to the same item, dead `not_found`, restricted `restricted`, missing `missing_body`, and the injection case readable with its instruction in the source text. Failed items expose no blocks and cannot enable Summary.
- **Timeline.** `ReadingService.Timeline("acquisition", 12, "")` saved totals equal the item count and remaining totals match current state. `Timeline("completion", ...)` keeps both `read` and `skimmed` for the reopened item.
- **PDFium.** Import `MAX_READER_VERIFY_PDF` when set, otherwise a generated PDF. Expect succeeded extraction and more than 200 characters in Reader.
- **Summary.** Enable the Agent on the injection item, run Summary, and check Chinese claims, exact citations, no envelope, and the item still `unread`.
- **Relation.** Assign the `corpus relation pair` Tag to the X post and the MCP report. Run Find connections. Expect a directed, version-scoped Suggested relation with both-side citations and the exact target model. A model validation failure is recorded and retried on up to three other tagged pairs.
- **Themes.** In Library record the light background, switch macOS dark mode, wait for `prefers-color-scheme: dark`, record the dark background, and restore the previous setting.
- **Keyboard.** Command-N opens Capture. Enter on a focused Library card opens Reader. Escape closes Manage tags.
- **Mixed language.** Save a note titled `混合语言笔记 / Mixed-language note` and check Reader shows it and `scrollWidth - clientWidth` is at most 1.

## Gotchas

- `.cache/corpus` is a development cache. A fresh checkout must run the collector, and raw fixtures are not committed.
- The corpus server gives each run a new port, so the app's canonical URLs are local to that run. The duplicate case still exercises redirect canonicalization against the first import in the same run.
- The long corpus report is imported as text, not as a PDF. PDFium is proven separately with the PDF import.
- The native Import PDF dialog cannot be driven from the automation socket. The journey calls the same `ReaderService.ImportPDFPath` method the dialog uses.
- The system appearance is a real machine setting. The journey restores the previous value even when a check fails.
- A relation task can fail output validation when the model quotes a candidate passage outside the supplied blocks, or proposes deleting an unknown Tag. The journey records each attempt and tries up to four tagged pairs. Do not weaken the validator to make this pass.
- The PDF source defaults to the PR-03 100-page GPT-4 fixture under `.scratch`; without it the driver writes a generated one-page PDF into the evidence directory.

## Insights

After the Timeline checks the driver reads `ReadingService.Insights` and opens `#/insights`.

- Insights `saved` over 12 weeks equals the Timeline acquisition total, and finished (read plus skimmed) is at least 2.
- The flow chart (`[data-chart='flow']`, `role=img`) names the same saved and finished totals. The unread-age chart (`[data-chart='age']`) names the same unread count.
- `.chart-data tbody tr` has one row per week plus one per age bucket, so every chart has an equivalent table.
- `.app-shell` carries `no-detail` and has two grid columns, so Insights uses the width of the detail panel.
- `13-insights.png` records the view with real corpus data.

Gotcha: the capture toast can still be visible in `13-insights.png` when the step runs within six seconds of the last capture. It does not affect the checks.
