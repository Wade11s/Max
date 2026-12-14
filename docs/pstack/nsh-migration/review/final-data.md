# Final data compatibility review

Verdict: ISSUES

Head: `009802810fc945ecb101a68f243be1304ee5ed42` (`0098028`). Working tree clean before the run; `git status --porcelain` showed only `?? docs/pstack/nsh-acceptance-swarm/` and `?? docs/pstack/nsh-migration/review/final-comments.md`, both pre-existing and not mine.

Range: `tools/migration/*`, `tools/verify/corpus_acceptance.py`, `tools/verify/corpus_acceptance.ts`, `tools/corpus/test_collect.py`, `docs/pstack/nsh-migration/{ts-offline-migration,data-contract,ts-reading-notes-api}.md`, `nsh/src/core/{store,types,service}.ts`.

Method: ran the five required commands; read the converter, verifier, generation validator and corpus driver in full; opened all nine preserved schema-5 databases read-only in Python and compared every table, every row and every scalar against the converted state; re-ran the fail-closed cases adversarially on `/tmp` copies of real preserved databases. No product code, test, config or other report was edited. The only file written is this report. `docs/pstack/nsh-migration/evidence/corpus.md` and `corpus-report.json` are rewritten by the corpus command but came out byte-identical (`git diff --stat` empty), so the committed evidence is reproduced exactly.

## What holds

Every mechanism the migration claims is real, not asserted:

- Backup. All nine copies are copied with the blob tree and the copied `reader.db` SHA-256 is compared to the source. Source mtimes are still Dec 9 and no `-wal`, `-shm` or `-journal` sidecar exists, so the source is never written.
- Idempotent conversion. Converting the same backup twice gives byte-identical trees; I also converted a real copy twice into the same existing output directory and got the same tree hash (`d93cb200…`), an identical report and zero `.tmp` files.
- Validation. `validate_generations.ts` opens the output through the real `GenerationStore`. Its counts equal `migration-report.json` for every library; I re-checked `relations-tags` and `corpus-acceptance` by hand and all 13 counters match.
- Fail closed. Independently reproduced on real database copies: missing column, extra column, gapped `schema_migrations`, older history, newer schema, foreign-key violation and tampered blob all exit 1 and leave the previous output byte-identical. An unknown table is reported with its row count and reason, never skipped. A newer store schema (`schemaVersion: 2` in pointer or state) errors with `newer_schema`.
- Rollback. Genuine. Truncating a newer generation to 128 bytes and pointing `current.json` at it makes the store recover to the previous generation, rewrite the pointer, and reopen clean.
- No silent row loss. Every converted table's row count equals its target collection length exactly, including the folds (`passages`+`highlights` → `passages`, `summary_citations` → `agentCitations`, `content_version_aliases` → `versions[].aliases`), in all nine copies. Every source row's values land intact inside one target record. The only value not stored verbatim is `agent_tasks.first_result_ms`, which becomes `startedAtMs + first_result_ms` as documented; I re-derived it for all 15 rows and it matches.
- Table accounting. 27 converted + 11 unconverted + 1 validated-only = 39 tables, and each of the nine report files names exactly the 39 tables the database has. Nothing is outside the report.
- Blobs. 71 referenced, 71 verified, 0 unreferenced source blobs. Zero rows of `resources` are orphaned across all nine copies, so the "derived registry" justification holds.

## IMPORTANT

- `tools/migration/legacy_sqlite_to_json.py:74` and `docs/pstack/nsh-migration/ts-offline-migration.md:96` say `tag_delete_proposals` has "zero rows in every preserved copy". It has 3 rows in 2 of the 9 copies (corpus-acceptance 1, relations-tags 2). One is an unresolved pending prompt with agent-authored reason text; two are resolved and their outcome and timestamp survive in `tagAuditRows` (`action: delete`, `1796817852056` matches `resolved_at_ms`). No user-authored content is destroyed, but the report emits a false statement into every `migration-report.json` and a reviewer relying on it would not look at these rows.
- `docs/pstack/nsh-migration/ts-offline-migration.md:98` and `legacy_sqlite_to_json.py:72` justify dropping `reading_recommendations` as "recomputed", but `ts-reading-notes-api.md:55,81` and `nsh/src/core/service.ts:1484` say `recommendations` is always `[]` and is never derived. All 3 rows are dropped, including one the user dismissed (`status: dismissed`, `dismissed_at_ms` set). That dismissal is a recorded user action, and the stated reason for losing it is contradicted by the API doc.

## MINOR

- `docs/pstack/nsh-migration/ts-offline-migration.md:97` says `agent_task_inputs` has "Six rows"; it has 3, all in `agent-summary-chat-bl2-agent-pi`. The other half of the justification is true: all 3 questions duplicate a `chat_messages` user turn and the one selection (263..287) lies inside the preserved block (263..423).
- `docs/pstack/nsh-migration/ts-offline-migration.md:115` totals "6 agent task rows"; the nine converted stores hold 15 `agentTasks`.
- `docs/pstack/nsh-migration/ts-offline-migration.md:40,62` name the collection `tagAudit`; the type, store and tests use `tagAuditRows` (`nsh/src/core/types.ts:979`, `store.ts:87`). The data survives (24 rows in relations-tags, 8 in corpus), so this is a naming error only.
- `legacy_sqlite_to_json.py:50` lists `runtime_provider`, `runtime_model`, `runtime_response_model` as required columns but the record at line 745 reads `provider` and `model` only, while `ts-offline-migration.md:67` says "runtime provider/model are preserved". No row at this head exposes the gap: 0 of 15 have a non-empty `runtime_*` that differs from `provider`/`model`, 1 has empty runtime fields, 0 carry `runtime_response_model`. Latent, not current loss.
- `ts-offline-migration.md:93` says folded tables are listed under `folded`; the report has `folded: []` and marks them inside `converted` with `foldedInto`.
- The verifier docstring says blob hashes are verified "against the source"; the verifier hashes the backup copies, and fidelity rests on the converter's name-hash check. Adequate in practice, imprecise as stated.

## Evidence

```
$ git rev-parse HEAD
009802810fc945ecb101a68f243be1304ee5ed42

$ python3 tools/migration/verify_offline_migration.py
PASS agent-summary-chat-bl2-agent-pi          items=1     rollback=2->1
PASS capture-inbox-bl2-capture                items=2     rollback=2->1
PASS corpus-acceptance-bl-corpus-1            items=25    rollback=2->1
PASS legacy-perf-1000                         items=1000  rollback=2->1
PASS library-views-bl2-library                items=2     rollback=2->1
PASS notes-selections-bl2-notes               items=1     rollback=2->1
PASS reader-controls-bl2-reader               items=1     rollback=2->1
PASS relations-tags-bl2-relations-pi          items=5     rollback=2->1
PASS today-queue-bl2-today                    items=2     rollback=2->1
report: .scratch/nsh-migration/runs/offline-migration-proof/verification.json
libraries: 9 failed: 0
```

`verification.json`: 9 entries, each with a distinct `sourceSha256`, a `treeSha256`, `backupBlobs` 2/2/45/2/4/2/2/8/4, the same 11 `unconvertedTables`, `rollback.mode: recovered` with `2->1`, and `failClosed: tampered blob rejected, previous output untouched`.

```
$ python3 tools/verify/corpus_acceptance.py
... 50 lines ...
corpus_acceptance: 50/50 checks passed
```

50/50. 20 items imported twice stay at 20 items and 20 versions, duplicate import is duplicate-only, reading state survives (`reading`, 2500 bps), and the six non-happy-path scenarios pass: duplicate redirect, dead link, restricted, missing body, fetch failure, prompt injection. NIST keeps 160142 characters. Injection text is stored as data, quotes back verbatim, and its selection persists as 1 passage. Final store: 25 items, 21 succeeded and 4 failed versions.

```
$ (cd tools/corpus && python3 -m unittest test_collect)
Ran 41 tests in 8.053s
OK

$ python3 -m unittest tools/migration/test_compare_sqlite.py tools/migration/test_legacy_sqlite_to_json.py tools/migration/test_prepare_ts_vendors.py tools/verify/test_nsh_slice1.py
Ran 74 tests in 1.465s
OK
```

Step 5, one store opened and compared to the report:

```
$ bun tools/migration/validate_generations.ts <abs>/relations-tags-bl2-relations-pi/run1
{"ok":true,"generation":1,"openInfo":{"mode":"clean",...},
 "counts":{"items":5,"versions":6,"blocks":74,"passages":0,"agentCitations":0,
 "readingEvents":4,"notes":0,"noteRevisions":0,"noteLinks":0,"tags":7,
 "relations":4,"agentTasks":3,"savedViews":0}}
```
Report for the same store: items 5, versions 6, blocks 74, passages 0, agentCitations 0, readingEvents 4, notes 0, noteRevisions 0, noteLinks 0, tags 7, relations 4, agentTasks 3, savedViews 0. Identical. Same result for `corpus-acceptance` (25/25/20429/6/9/1/1/3/2/2).

Fail-closed reproduction on `/tmp` copies of real preserved databases:

```
missing column -> error: schema mismatch for notes: expected [... 'markdown' ...]   EXIT=1, tree unchanged
extra column   -> error: schema mismatch for notes: ... 'secret_extra'              EXIT=1
gapped [1,2,4,5] -> error: unsupported schema migrations [1, 2, 4, 5]               EXIT=1
older [1,2,3,4]  -> error: unsupported schema migrations [1, 2, 3, 4]               EXIT=1
fk violation     -> error: source foreign_key_check failed: 2 violation(s)          EXIT=1
unknown table    -> unknownTables ["mystery_durable"], rows 1, reason "unknown table; no schema-5 mapping defined"
```

Row and scalar census (all nine copies): 0 row-count mismatches, 0 orphaned `resources` rows, 0 unreferenced blobs, 0 dropped scalar values outside `first_result_ms`, 0 tables missing from a report.

## Unverified gaps

- The operator's real library was never opened, only the nine preserved copies. The docs state this gap themselves.
- Crash-during-publish was not exercised. Publish order and temp-file rename were read in code, not interrupted.
- `compare_sqlite.py` compares two SQLite databases and was only exercised by its unit tests; it was not run end to end against a real before/after pair here, and it is not part of the converter path.
- The "enriched like the legacy Go read path" claim for `noteLinks` was checked against the converter and its fixtures only; the legacy Go code was removed at `a12bfab` and was not run.
- Blob backup fidelity is argued through the converter's content-hash check, not by an independent hash of the source blob tree.
