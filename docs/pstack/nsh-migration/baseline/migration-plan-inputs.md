# Migration plan inputs from the baseline

Scope of this file: what the baseline evidence proves must be preserved, in what order the riskiest units should migrate, and which gates close each unit. NSH capability choices (TSX, TSX plus Rust, Rust) belong to the capability inventory; this file only states the behavior each mode must reproduce.

## Non-negotiable equivalences

1. Data first. Schema authority is schema_migrations versions 1 to 5 in reader.db, journal_mode delete, user_version 0. Nine preserved DBs (39 tables, integrity ok, FK clean) are the rehearsal inputs. A migration unit passes only when its DB opens read-only in the new stack, dumps equal the baseline normalized dump after ID and timestamp normalization, and a rollback copy still opens in the legacy app readers used for the baseline.
2. Reading state rules. Open moves unread to reading and triages. Summary and Chat never finish. Only explicit Finish(read) or Finish(skimmed) completes. Reopen clears current completion only; reading_events keep both completions. Archive is independent of completion and shortlist.
3. Citation exactness. Every claim and both relation sides must resolve to exact source slices with block, offsets, and page where present. Validators fail closed on unlocatable quotes. This behavior passed for pi Summary/Chat, pi and fx relations, and the corpus prompt-injection summary.
4. Failure honesty. Dead, restricted, and missing-body captures record stable failure codes and expose no knowledge text. Pending or failed extraction cannot produce Summary, Chat, or relations.
5. Agent task lifecycle. Tasks persist queued, running, succeeded, failed, cancelled. Restart marks running tasks failed/interrupted with no result resource and no automatic retry. Cancel writes no artifact. Regenerate creates a new version and resource.
6. fx caveat. fx relations pass at baseline. fx Summary/Chat selection through visible settings fails deterministically at baseline (only the summarize default persists, driver times out). Decide before the Agent unit: reproduce the defect as a known legacy bug with a failing test, or fix selection persistence as an explicit behavior change. Do not gate fx Summary/Chat equivalence on a path that never worked in the measured driver.

## Suggested unit order and gates

| Order | Unit | Baseline gate |
| --- | --- | --- |
| 1 | Store and schema v5 on preserved DBs | All 9 preserved DBs: integrity ok, normalized dump row equality, corpus DB with 20429 text_blocks and FTS5 chunks readable |
| 2 | Capture and extraction (URL, alias, failure codes, duplicate) | capture-inbox and corpus anomaly checks; NIST long text >100000 bytes preserved |
| 3 | Reading, Today, Timeline, Insights | reader-controls, today-queue, corpus timeline/insights; seeded 1000-item counts (Today 145, saved 155) |
| 4 | Notes, selections, tags, saved views | notes-selections, library-views, human tag rename alias rule |
| 5 | PDF import with PDFium-equivalent extraction | Corpus pdfium checks; needs a real multi-page fixture baseline before this unit (current baseline used a generated 1-page PDF) |
| 6 | Pi Agent Summary/Chat streaming, cancel, restart | agent pi drives x2 plus restart 15/15; streamed text has no envelope syntax, artifacts store none |
| 7 | Relations and Agent tag operations, both adapters | relations pi and fx drives; merge/undo idempotence; delete proposal requires confirmation |
| 8 | fx Summary/Chat | Blocked on the baseline decision in item 6 above; relations path already proven |
| 9 | Native UI finishing: themes, widths, keyboard, focus, charts | Light/dark oklch surfaces measured; sub-1120px layouts need a new resized-window baseline before gating |

## Performance gates

No number in baseline-report.md is a quiet-machine comparable baseline. Before any NSH speed claim, rerun on an idle machine: packaged cold launch (5 samples), 1000-item Today/Timeline/Library refresh (5 samples each), 1000-assignment merge/undo (5 samples). Keep the harness budgets (cold launch median under 10 s, refreshes under 2 s, merge/undo under 2 s) as pass/fail gates, and record uptime with every run. Agent timings are provider-bound; gate on the 120 s Summary/Chat and 240 s relations caps plus citation validity, never on median seconds.

## Known baseline defects to carry forward explicitly

- fx Summary/Chat settings selection timeout (2 of 2 runs).
- scripts/reader-e2e/drive.py workflow scenario failure at progress-50; its perf section passes. Use reader_verify.py as the migration gate driver.
- Package manifest gitDirty from parent run files; cosmetic for the baseline, but NSH packaging should record dirty state the same way.
