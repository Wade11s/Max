# PR-07 Relations and Agent Tags evidence

Branch `pr-07-relations-tags`, PR #8, based on main `44ffd6e`. All checks below ran against the working tree that this file is committed with.

## Real app, target model

- Driver: `python3 tools/verify/reader_verify.py drive --feature relations-tags --timeout 900`
- Run: `rel-092523-14456`
- Result: 32 of 32 checks passed. Evidence JSON and eight screenshots survive cleanup in `/private/tmp/max-reader-verify/runs/rel-092523-14456/evidence/relations-tags/`.
- Model: `magpie` / `dgx-spark/Inkling-2-Mini`, recorded on both tasks as requested and runtime model.
- Relation samples: first task 33.0 s (first result 26.3 s), later-version task 27.0 s (first result 20.9 s). Both under 240 s.
- Stored facts: 4 relations, 8 relation citations across both sides, 2 recommendations.
- Agent Tag merges: `localfirst` into `local first`; `local first` into `local-first-reading`. Merge history shows Agent provenance; Undo restored the earlier state.
- Delete proposals: two tasks proposed deleting `misc`; after the user confirmed one, both open proposals resolved, the Tag was gone, content count was unchanged, and the delete audit row carried Agent origin.
- Recommendations started empty on Today, appeared only after the relation tasks, rendered in their own section, and one dismissal removed only that recommendation.
- Repeating a fresh merge returned `changed: false` with the same merge id.

## Screenshots

| File | SHA-256 prefix |
| --- | --- |
| `01-relation-suggested.png` | `8818926b38b2d544` |
| `02-relation-citation.png` | `16e11f7209550170` |
| `03-relation-pinned.png` | `32aafd1bb579ea6d` |
| `04-relation-later-version.png` | `61dcd84f6c66129d` |
| `05-relation-dismissed.png` | `3f7b853773ce771e` |
| `06-tag-merge-audit.png` | `5d81ce652ec92104` |
| `07-tag-delete-proposal.png` | `043623e156213a95` |
| `08-today-recommendations.png` | `94ccb66033e75b07` |

## Merge performance

- Driver: `python3 tools/verify/reader_verify.py drive --feature relations-tags-perf --timeout 900`
- Run: `relperf-092702-28176`. Result: 4 of 4 checks passed.
- Seed: 1,000 Tag assignments, 200 on the source tag.
- Samples (merge + undo): 0.122, 0.118, 0.123, 0.114, 0.121 s. Median 0.121 s, limit 2 s.
- Every sample moved 200 assignments, recorded no errors, and left `tag_assignments` at 1000 after undo.
- Screenshot: `01-tag-merge-perf.png`.

## Invalid proposals and errors

- First live attempt: the model put a resource id in the tag `name` field for an assign operation. The store rejected it (`tag "ci_..." does not exist`) and the task failed with `commit_failed`, writing no relation. Fix: the envelope now uses `tag`, `resource`, `from`, and `into`, and the parser rejects fields from another operation shape. The accepted attempt is the run above.
- No relation task exceeded 240 s in the accepted run. No invalid proposal or task error was recorded in either accepted sample.
- Rejected attempts left no relation, recommendation, or Tag change.

## Repository checks

- `gofmt -l internal cmd`: empty.
- `go vet ./...` and `go vet -tags e2e ./...`: pass.
- `go test ./...`: pass.
- `go test -race ./...`: pass.
- `bun run generate`: no drift in `frontend/src/mygo.ts`.
- `bun run typecheck`, `bun run test:web` (26 tests), `bun run build:web`: pass.
- `python3 tools/verify/selftest.py`: pass.
- Unit coverage for this PR includes candidate limits, invented targets, directed uniqueness, contradictions, exact version dismissal, later-version suggestions, recommendation separation, prompt injection, Tag operation validation, merge repeat, merge undo, later user removals, and confirmed deletion.

## Known limit

The real app has no source-update command in this PR. `ReadingService.SeedLaterVersion` exists only in the e2e build and creates a real version and blocks through the store so the later-version relation behavior is proven in the real app. A production source-update path remains outside PR-07.

## Head `afea587` follow-up fixes

Three defects found in review are fixed at head `afea587`, binary SHA-256 `80d2562fcd1f3fb1`.

1. **Counts on reading commands.** `OpenItem`, `RecordProgress`, `FinishReading`, `ReopenItem`, `ArchiveItem`, and `ShortlistItem` returned `view()`, which never read `RelationCounts`, so a card patched from that answer lost its badge. All six now answer through `GetItem`.
2. **No readable candidates.** Candidate selection accepts shared-Tag and search hits, but packing drops items without a succeeded version. When every hit was dropped the run spec failed validation and the task died as `protocol: the agent run failed`. The worker now records the attempt and completes with no relations and no recommendations, without a provider call.
3. **Agent Tag refresh and Related overflow.** The completion effect reloaded relations only, so a new Agent Tag rendered as a raw id until an unrelated refresh, and a stale count badge waited for the next list load. It now reloads relations, assignments, Tags, and the item together. `TagChips` never prints an internal id, and Related keeps the first four rows plus a `View all` control (`data-action='detail-relations-more'`) so a pinned relation cannot disappear.

### Regressions

- `internal/app/knowledge_test.go`: `TestItemMutationsReturnCurrentRelationCounts` failed with `OpenItem returned relations {Pinned:0 Suggested:0}, want {Pinned:1 Suggested:1}`.
- `internal/ipc/reading_test.go`: `TestReadingServiceMutationsSerialiseRelationCounts` covers the six mutation DTOs.
- `internal/app/relations_test.go`: `TestRelationTaskWithoutReadableCandidatesCompletes` failed with `task ended failed while waiting for succeeded (protocol: the agent run failed)`; it now asserts zero runner calls, zero relations, zero recommendations.
- `frontend/src/App.test.tsx`: the Agent Tag chip rendered `tg_agent✦×` instead of `machine learning` before the refresh fix.
- `frontend/src/views/dom.test.tsx`: `DetailPanel` regressions for `View all` past the fourth row and for the chip label, resolved and unresolved.

### Real app at `afea587`

- `relations-tags`, run `run-051206-0e71`: 40 of 40 checks, 9 screenshots, evidence validated and cleaned. New checks pass: three reading commands carry the pinned count, every assigned Tag renders its name, a task whose only tagged neighbor failed extraction settles `succeeded` with no relation.
- Samples: first task 19 s (first text 12.6 s), later-version task 60 s (first text 52.3 s). The no-candidate task made no provider call.
- `relations-tags-perf`, run `run-051343-fdec`: 4 of 4 checks, 1,000 assignments, 200 moved per sample. Samples 0.118, 0.127, 0.168, 0.119, 0.111 s, median 0.119 s, limit 2 s. `tag_assignments` stayed at 1000 after every undo.
- `solo.html` is a new fixture: its title shares no vocabulary with the other fixtures, so the failing neighbor is the only candidate for the no-candidate check.

### Repo checks at `afea587`

- `gofmt -l internal cmd tools`: empty. `go vet ./...`: pass. `go test ./...`: pass. `go test -race ./internal/app ./internal/store ./internal/ipc`: pass.
- `bun run generate`: no drift. `bun run typecheck`, `bun run test:web` (31 tests), `bun run build:web`: pass.
- `python3 tools/verify/selftest.py`: 32 of 32 checks.
