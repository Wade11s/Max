# Production NSH migration plan

> Status: the migration landed at 0098028; legacy runtime deletion is complete at a12bfab and final acceptance is recorded in `evidence/acceptance.md`. The authorization note below is historical.

## Goal and operator choice

Migrate Max to a pure TypeScript and TSX NSH app on the `nsh-migration/autopilot-full` branch. On 2026-12-10 the operator selected option 2. The application runtime contains no Rust, Go, MyGo, React WebView, or Node sidecar. Offline migration and verification tools do not ship in the app runtime.

No pull request, push, merge, installer publication or real-user-data write was authorized. Legacy deletion landed only after acceptance (a12bfab). Local commits and local debug `.app` builds are allowed. Every runtime check uses a fresh `MAX_READER_DATA_DIR` under `.scratch/nsh-migration/runs`.

The first pure TS probes passed on real macOS. JSON generation recovery works. HTML extraction matches 1,411 characters. PDF extraction matches 7,359 characters. Corpus, packaged and live acceptance are recorded in `evidence/acceptance.md`. See `ts-production-plan.md`.

## Durable data

The app uses versioned JSON and content-addressed blobs instead of SQLite schema 5. `LibraryStateV1` contains a schema version, generation, and typed collections for content, versions, blocks, passages, citations, reading events, Today overrides, notes, revisions, and links. Later units add typed Tags, Relations, Agent, and saved-view collections.

A single TypeScript writer serializes commands. Every command clones state, writes a new `generations/<n>/state.json`, and atomically replaces `current.json`. Startup ignores temporary files, validates the pointer, and scans generations newest first when recovery is required. Content blobs use temporary files and atomic renames. Unknown newer schema versions fail closed.

Ranges remain half-open Unicode scalar offsets tied to immutable versions. TypeScript derives every stored quote from the normalized blob. TSX never submits or invents a stored quote. Duplicate capture is idempotent. Retry creates ordinal+1. Invalid ranges or guarded mismatches abort the whole command.

Legacy SQLite is an offline migration input only. A conversion tool reads preserved database copies and emits JSON generations plus blobs. The app never opens SQLite.

## Runtime layout

- `nsh/App.tsx` mounts the native TSX shell.
- `nsh/src/api/reader-core.ts` keeps the TSX-facing contract without a native module import.
- `nsh/src/core/` owns TypeScript domain types, generation storage, ingestion, commands, and projections.
- `nsh/src/shell.tsx` and `nsh/src/views/` own presentation and window-local state.
- `nsh/vendor/` contains generated PDF.js and Readability bundles with declarations and license notices.
- `tools/migration/` contains rerunnable vendor and offline conversion tools.
- `nsh/*.test.tsx` and `nsh/.macos/` contain headless and real-macOS journeys.
- `tools/verify/nsh_slice1.py` drives packaged capture, selection, citation, and reopen evidence.

Existing Rust source is comparison history only. Do not extend it. Delete it and the remaining legacy runtime in one wave after complete TS acceptance.

## Verification boundaries

1. Pure TS store, ingestion, capture, immutable versions, Reader snapshots, selections, and citations.
2. Reading transitions, Today, Timeline, Insights, and Notes.
3. Offline legacy conversion and normalized comparison.
4. Tags, Relations, saved views, and native PDF picking.
5. Packaged Pi/fx, cancellation, restart recovery, full corpus, accessibility, themes, and performance.
6. Independent non-author verification and one-wave legacy deletion.

The legacy `verify-reader` skill drives MyGo and does not verify this app. Use `nsh test --target macos`, native Accessibility Tree evidence, `tools/verify/nsh_slice1.py`, and read-only offline comparisons. Compilation, screenshots without behavior, and test-only stand-ins are not behavioral passes.
