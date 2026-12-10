# Pure TypeScript tools review

Verdict: ISSUES. Reviewer `304513` completed and was removed.

## Accepted findings and parent fixes

- `read_json_facts` could raise raw `AttributeError`, `KeyError`, and `TypeError` on malformed generations. A wrapper now converts all expected shape errors to `FactsError`. Tests cover non-object state, missing hashes, invalid ranges, and mixed ordinal types.
- The offline converter emitted blocks and current-version pointers to unknown versions. It now rejects both before publication. A new test proves no pointer is written.
- Several JSON rows still said SQLite. They now say storage or JSON as appropriate.
- `ts-offline-migration.md` had a wrong generation path and stale provenance statements. Both are corrected.
- `seed_ts_slice1.ts` now rejects an empty snapshot and has a documented offline invocation.
- Obvious comment slop in the vendor generator and its tests was removed.
- The final packaged evidence will be rerun after the core corrections and final driver changes, so it is bound to the committed head.

## Verification

The parent rerun passed 72 tests across the packaged driver, comparator, offline converter, and vendor generator. `prepare_ts_vendors.py --check` also passes. Core fixes are a separate lane and do not change these tool results.
