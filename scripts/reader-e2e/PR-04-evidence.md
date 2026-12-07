# PR-04 evidence

Code head: `e6014ccc02e55bfd7a30032ccd99896693e60602`.

Machine: macOS 27.2.1, arm64. Load at the start of the real-app run: 8.64, 8.01, 8.54.

## Repository checks

| Check | Command | Result |
| --- | --- | --- |
| Format | `gofmt -l .` | no files |
| Vet | `CGO_ENABLED=0 go vet ./...` | pass |
| Unit and integration | `CGO_ENABLED=1 go test -count=1 ./...` | pass |
| Race | `CGO_ENABLED=1 go test -race -count=1 ./...` | pass |
| Frontend typecheck | `bun run typecheck` | pass |
| Frontend tests | `bun run test:web` | 16 pass |
| Frontend build | `bun run build:web` | pass |
| Generated drift | `bun run generate && git diff --exit-code -- frontend/src/mygo.ts` | no drift |

New Go tests cover Today order and hide, Shortlist preservation, weekly review counts, stale threshold, reading history after Reopen, Note conflicts and revisions, selection anchors, human relation, Tag merge repeat and undo, confirmed deletion, saved views, and Timeline grouping. The existing store tests cover merge undo after a later user removal.

## Real macOS app

Command:

```sh
CGO_ENABLED=1 go build -tags e2e -o /tmp/reader-e2e ./cmd/reader
python3 scripts/reader-e2e/drive.py --app /tmp/reader-e2e --out /tmp/reader-e2e-final --workflow-only --perf-count 1000
```

Result: `pass: true`. Forty workflow checks and seven restart checks passed. The run used isolated data directories under `/tmp/reader-e2e-final`.

The run drove capture, Open, progress, Shortlist, Finish read, Reopen, Finish skimmed, Archive and Undo, Today reorder, removal and restore, weekly review, stale threshold, Timeline acquisition and completion, saved view save, pin and delete, Notes, selection Save Passage, Highlight, Tag, Note, disabled Ask Agent, human Relation, Tag create, rename, merge, undo and confirmed delete. It then restarted the app and checked hidden Today state, Shortlist, Notes, Tag rename, stale threshold, saved-view deletion, and immutable finish history.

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

Each sample starts from Notes and navigates to the measured view. The timer stops when the view renders the expected rows or cards.

| View | Samples (s) | Median (s) | Range (s) | Limit (s) |
| --- | --- | --- | --- | --- |
| Today | 0.068, 0.023, 0.021, 0.024, 0.021 | 0.023 | 0.021 to 0.068 | 2 |
| Timeline | 0.064, 0.024, 0.024, 0.025, 0.022 | 0.024 | 0.022 to 0.064 | 2 |
| Filtered Library | 0.014, 0.010, 0.012, 0.024, 0.022 | 0.014 | 0.010 to 0.024 | 2 |

Correctness checks passed:

- Today showed 65 entries and 195 total minutes, matching the seed.
- Timeline showed 150 saved items in eight weeks, matching the seed.
- The filtered Library returned 30 Paper cards on the first page and the oldest-first order was correct.
- Every measured view kept `scrollWidth <= clientWidth`.

No limiting layer regressed. The work is local SQLite reads plus React render. The first Today and Timeline samples include the initial route load after seeding.

## Artifact

The full run summary, check list, and screenshots are in `/tmp/reader-e2e-final`. They are not committed because screenshots are machine-specific.
