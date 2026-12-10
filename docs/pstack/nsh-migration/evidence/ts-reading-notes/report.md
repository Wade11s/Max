# Pure TypeScript reading and Notes evidence

## Goal

Implement reading transitions, Today, Timeline, Insights, and Notes in the pure TypeScript core, and run every headless app journey on the real TypeScript service instead of a native-module stand-in.

## Verified results

- Core and API tests: 41 pass across six files. New coverage includes every reading transition with exact event counts, rollback on invalid transitions, Today ordering with hidden-slot moves and unhide, Timeline week buckets plus corrected cursor paging over 105 seeded finishes, Insights rows and age buckets, and Notes create, edit, stale-revision conflict, exact-coordinate linking, idempotent re-link, and bounds.
- Headless app suite: 13 journeys pass on the real service against an isolated generation store. Two journeys stay as explicit `test.skip` bodies and are listed below.
- Real macOS suite: 12 of 12 pass from a fresh seeded store. The fixture server now serves distinct articles at `/article-2`, `/article-3`, and `/article-4`, and the suite declares live loopback network.
- Nine converted legacy libraries still validate and open through the real store.
- Vendor check, Python suites, and `git diff --check` pass.

Logs are `.scratch/nsh-migration/logs/ts-reading-macos-fresh-all.log`, `ts-headless-parent-all.log`, and `ts-reading-parent-check.log`.

## Behavior corrections found while integrating

- The real-macOS target blocks network by default, so loopback capture failed with `fetch_failed`. The suite now opens the app with `network: "live"`.
- Query-string fixture URLs canonicalize to one item, which is correct behavior. Distinct journeys now capture distinct paths.
- The Timeline completion cursor now names the last returned row. The previous cursor named the first unreturned row and dropped one entry at each page boundary.

## Blocked journeys

- Today recommendations need durable recommendation records, which `LibraryStateV1` does not have. The list stays empty and no data is invented.
- The Notes stale-revision editor conflict needs two live writers on one store. Each service instance owns its in-memory generation state, so the test cannot produce the conflict without a stand-in. The store-level conflict is covered by the core Notes test.

## Remaining limits

`staleDays` stays at the legacy default of 30 because the JSON state has no settings record. Commits remain rename-only and rewrite the full state, as recorded in the slice 1 evidence.
