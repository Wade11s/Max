# Pure TypeScript slice final review

Verdict: PASS. Reviewer `bda524` completed and was removed.

## Confirmed fixes

The reviewer verified every previously accepted core and tools finding against code and tests: rename-only durability reporting, fail-closed dangling pointers, body timeout with a five-redirect cap, single-flight initialization, validator strictness, generation retention, honest open reporting, rune range checks, explicit test isolation, and a failing PDF parity test. It reran 72 Python tests, the vendor check, `nsh check`, and all 33 core tests.

## Parent actions after the review

- The redirect deviation in `ts-slice1-api.md` now states the five-redirect limit and the remaining no-stream, no-length fallback.
- The offline converter omits `failureCode` and `failureMessage` when the source value is NULL instead of emitting JSON `null`. Empty strings stay empty. Two tests cover both cases.
- `pruneGenerations` no longer swallows every error internally. The commit boundary chooses best-effort retention explicitly, and removal failures no longer hide inside the pruning loop.
- A stale `Passage.kind` statement in `ts-offline-migration.md` was corrected.

## Remaining low-risk items

- A cached open report keeps the generation from the first open.
- JSON storage proof uses created directories rather than a file hash.
- A response with neither a stream nor a content length is still read before the size check.
- Durable records still use plain strings instead of branded ID types, and the API DTO mirror is duplicated.
- JSON-mode evidence keeps the historical `sqlite-facts` file names.

## Final verification at this head

73 Python tests, the vendor check, `nsh check`, 33 core tests, and nine converted libraries pass. Packaged evidence is bound to `.scratch/nsh-migration/runs/ts-packaged/ts-slice1-final-4`.
