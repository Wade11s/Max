# Slice 2 evidence: reading state, Today, Timeline, Insights

## Scope

This unit adds native reading transitions, persisted `reading_events`, Today ordering and hide/restore, acquisition and completion Timeline, and 12-week Insights with five unread-age buckets. It builds on commit `0a08410`; no legacy runtime was deleted and no real user data was used.

## Verified results

- `nsh check`: PASS. Final log: `.scratch/nsh-migration/logs/slice2-check-final-3.log`.
- Headless NSH suite: **63/63 PASS**. This includes the 51 Rust tests collected through the three crate targets and 12 TSX journeys. Final log: `.scratch/nsh-migration/logs/slice2-headless-final-4.log`.
- Direct Rust suite: **17/17 PASS** for each of `lib`, `inspect_slice1`, and `seed_slice1`; doc-tests PASS. `cargo fmt --check` PASS. Logs: `.scratch/nsh-migration/logs/slice2-cargo-fmt-final-4.log` and `slice2-cargo-test-final-4.log`.
- Real macOS suite: **11/11 PASS**. Five slice-1 journeys remain green; six slice-2 journeys cover distinct captures without boot-time `open`, reading finish/reopen/archive/shortlist/plan, planned-item Triage, Today move/hide/unhide, completion-history opening, and Insights chart/live-region/Escape/data tables. Final log: `.scratch/nsh-migration/logs/slice2-macos-all-9.log`.
- Release build and local package: PASS. `nsh build` and `nsh package --target macos` completed. Logs: `.scratch/nsh-migration/logs/slice2-build-final.log` and `slice2-package-final.log`.
- Packaged artifact: `.scratch/nsh-migration/runs/slice2-package/Max Reader.app`; **58,103,868 bytes (55.41 MiB)**. Strict codesign verification PASS in `slice2-codesign-final.log`. This is a local ad-hoc debug artifact, not a published installer.

## Defects fixed during verification

- Today override deletion now removes only the requested item instead of clearing every manual override.
- Acquisition Timeline creates week/day buckets before inserting entries, so the first event in a previously empty bucket is not lost.
- Real Timeline history rows have stable ordinal test IDs; the `Each` index accessor is invoked rather than stringified.
- Reading commands are serialized through a promise queue instead of dropping a command when another transition is active. The real macOS finish/reopen/archive/shortlist/plan/Triage behavior passes.
- The real three-pane test closes its Details overlay and restores the wide viewport after the narrow-layout assertion, preventing cross-test UI obstruction.

## Explicitly not accepted

- **Progress-slider interaction remains BLOCKED.** The control is rendered and the Rust basis-point command is implemented, but repeated headless and real-macOS input attempts did not produce a verified commit. No slider-interaction pass is claimed.
- **Slice 2 packaged UI behavior is BLOCKED by desktop interaction policy.** The packaged regression launch returned `launch --activate takes key focus or raises a window, which the interaction policy does not allow`. The driver therefore recorded one FAIL launch row and six BLOCKED behavior rows, then cleaned its scratch home successfully. Evidence: `.scratch/nsh-migration/runs/slice2-packaged-verify/slice2-package/evidence/slice1/{evidence.json,report.md}` and `.scratch/nsh-migration/logs/slice2-package-cycle.log`. Real-target development-host results above do not substitute for packaged behavior.
- Full corpus import, anomaly matrix, notes/tags/relations, native PDF picker, real packaged Pi/fx, migration rehearsal, complete themes/keyboard coverage, and final performance acceptance remain open.
