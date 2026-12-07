# PR-04 evidence

Code head: `7d35969` (backend and UI fixes). This commit adds the workflow seed, the driver checks, and this file.

Machine: macOS 27.2.1, arm64. Load at the start of the run: 9.90, 10.21, 10.47.

## Repository checks

| Check | Command | Result |
| --- | --- | --- |
| Format | `gofmt -l .` | no files |
| Vet | `CGO_ENABLED=0 go vet ./...` and `go vet -tags e2e ./...` | pass |
| Unit and integration | `CGO_ENABLED=1 go test -count=1 ./...` | pass |
| Race | `CGO_ENABLED=1 go test -race -count=1 ./...` | pass |
| Focused repeat | `go test ./internal/app/ -run 'TestToday|TestTimeline|TestSelections|TestNotes' -count=20` | pass |
| Frontend typecheck | `bun run typecheck` | pass |
| Frontend tests | `bun run test:web` | 21 pass in 5 files |
| Frontend build | `bun run build:web` | pass |
| Generated drift | `bun run generate && git diff --exit-code -- frontend/src/mygo.ts` | no drift |

## Regressions added

Backend, each an exact scenario from the review:

- Today keeps `C B A D` after opening a new item, and Hide then Unhide returns `C B A D` with the item in the same slot. Moving clocks: items are opened one minute apart.
- Today returns 125 entries (120 Continue Reading, 5 Shortlist), reorders and hides past the old 100-item page, and restores the item at index 109.
- Timeline returns 130 acquisitions across three days: every day's `saved` equals its attached entries and the week total matches. Moving the clock one week slides the window to zero.
- `ListSelections` returns 31 passages and 31 highlights with `hasMore: false`.
- A note from a selection returns typed `content` and `passage` sources with block id, quote, and char range.
- `NoteLinksForNotes` reads 20 notes with two links each in one bounded query.
- IPC returns all 31 highlights and the typed note sources.

Frontend, real DOM (`jsdom`) and the macOS app:

- Enter on a nested Today button does not open the reader; Enter on the row does.
- The tag manager focuses `New tag name` and closes on Escape.
- The global Notes empty state differs from the item empty state, and `Open passage` calls the source with its block id.
- A relation target is a `BUTTON` carrying the target id and opens the target.
- Acquisition Timeline renders all 130 entries and shows no Load more.

## Real macOS app

Command:

```sh
CGO_ENABLED=1 go build -tags e2e -o /tmp/reader-e2e-fix ./cmd/reader
python3 scripts/reader-e2e/drive.py --app /tmp/reader-e2e-fix --out /tmp/reader-e2e-fix-run --workflow-only --perf-count 1000
```

Result: `pass: true`. Fifty workflow and restart checks passed with no errors. The run used isolated data under `/tmp/reader-e2e-fix-run`.

New workflow checks:

- The tag manager focuses `New tag name`; Escape closes it.
- A selection note returns `content` and `passage` sources; the passage source carries a block id and quote.
- A relation target is a `BUTTON` for the target item; clicking it opens the target reader.
- Capture, Open, and Today: `[report, blog, xpost]` after a new automatic arrival, and the same order after Hide then Unhide.
- Notes view `Open passage` opens the source item and marks the cited block.
- The Tag delete click waits out the post-undo busy state, then confirms with `.danger`.

The driver now waits for buttons to leave the busy state before Rename, Merge, Undo, Create, and Delete. The Delete failure was a swallowed click in the driver, not an app defect.

Screenshots:

```text
11-reader-controls.png
12-tags.png
13-selection-toolbar.png
14-today.png
15-timeline-completion.png
16-timeline-history.png
17-library-saved-view.png
18-notes.png
19-tag-manager.png
20-workflow-restart.png
20-perf-library.png
```

The legacy capture, cold-launch, and PDF sections were not rerun in this focused pass. PR-03 owns that evidence.

## Refresh performance at 1,000 items

The seed now opens 120 items and shortlists 25, so Today must show 145 rows, and it saves 31 highlights on one item. Each sample starts from Notes and navigates to the measured view. The timer stops when the view renders the expected rows or cards.

| View | Samples (s) | Median (s) | Range (s) | Limit (s) |
| --- | --- | --- | --- | --- |
| Today (145 rows) | 0.064, 0.043, 0.043, 0.042, 0.040 | 0.043 | 0.040 to 0.064 | 2 |
| Timeline (150 entries) | 0.066, 0.040, 0.036, 0.032, 0.029 | 0.036 | 0.029 to 0.066 | 2 |
| Filtered Library | 0.018, 0.011, 0.010, 0.010, 0.010 | 0.010 | 0.010 to 0.018 | 2 |

Correctness checks passed:

- Today returned 145 entries and 435 total minutes, matching the seed, so the 100-item cap is gone.
- Timeline showed 150 saved items in eight weeks. Fifty day headers each matched their attached entries, and the eight week headers summed to 150. No Load more button rendered.
- The 31 seeded highlights all rendered in the Reader.
- The global Notes view showed `No notes yet. Write the first one below.`
- The filtered Library returned 30 Paper cards, and oldest-first order was correct.
- Every measured view kept `scrollWidth <= clientWidth`.

No limiting layer regressed. The work is local SQLite reads plus React render. The first Today and Timeline samples include the initial route load after seeding.

## Artifact

The full run summary, check list, and screenshots are in `/tmp/reader-e2e-fix-run`. They are not committed because screenshots are machine-specific.
