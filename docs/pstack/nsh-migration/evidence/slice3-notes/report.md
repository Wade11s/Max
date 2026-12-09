# Slice 3A evidence: native revisioned Notes

## Scope

Adds schema-5-native Notes with create, optimistic-concurrency edit, immutable revision history, bounded note/source-link reads, and idempotent links to stored passages. The Details pane now provides an inline native editor. No legacy runtime was removed.

## Verification

- `nsh check`: PASS — `.scratch/nsh-migration/logs/slice3-notes-check-final.log`.
- Full headless suite: **70/70 PASS** — 57 Rust tests across three targets plus 13 TSX journeys. The Notes journey creates a selection, saves a linked note, edits it to revision 2, simulates an external revision 3, and proves the stale UI write is rejected without replacing stored text. Log: `.scratch/nsh-migration/logs/slice3-notes-headless-final.log`.
- Direct Rust: **19/19 PASS** for each crate target and doc-tests PASS. Notes tests prove create/edit/link/idempotent-link/reopen and stale/empty-write rollback. Log: `.scratch/nsh-migration/logs/slice3-notes-rust-final.log`.
- Real macOS: **12/12 PASS**, including the Notes journey. It creates a uniquely titled note linked to the active saved passage, edits it to revision 2, opens a fresh app instance on the same isolated data directory, and reads the edited title, revision and source link back from SQLite. Screenshot: `.scratch/nsh-migration/logs/slice3-ui-macos-notes.png`; suite log: `.scratch/nsh-migration/logs/slice3-notes-macos-final.log`.
- `nsh build`: PASS — `.scratch/nsh-migration/logs/slice3-notes-build-final.log`.

## Boundaries and remaining work

- The real-target fresh app instance proves fresh JS state and SQLite rereads; it is not a separate macOS process-restart measurement.
- Notes deletion, full revision-history browsing UI, Tags, Relations, saved views, and packaged Notes behavior remain open.
- The slice-2 packaged desktop-policy launch blocker and Progress-slider input blocker remain unchanged. No new packaged Notes pass is claimed.
