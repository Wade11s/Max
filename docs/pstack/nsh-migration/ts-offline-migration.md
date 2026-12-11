# Offline migration: legacy SQLite schema 5 to LibraryStateV1

Goal. A preserved schema-5 `reader.db` copy converts, offline and read-only, into a `LibraryStateV1` JSON generation plus content-addressed blobs that the pure TypeScript store can load. The converter is `tools/migration/legacy_sqlite_to_json.py`. It never opens the source database for writing, never writes outside the caller-selected output directory, and never claims tables it did not convert.

## Usage

```bash
python3 tools/migration/legacy_sqlite_to_json.py \
  --db <preserved-reader.db> \
  --out <scratch-output-dir> \
  [--blobs-root <dir-containing-sha256/>] \
  [--generation 1]
```

`--blobs-root` defaults to `<db parent>/blobs`, which matches both a preserved baseline copy and a real data directory. `--generation` defaults to 1 and only costs determinism if the caller changes it. The tool prints one JSON summary line with counts, `unconvertedTables`, and `unknownTables`. Errors go to stderr with exit 1 and publish nothing.

All nine preserved copies convert with:

```bash
for db in .scratch/nsh-migration/baseline/dbs/*/reader.db; do
  name=$(basename "$(dirname "$db")")
  python3 tools/migration/legacy_sqlite_to_json.py \
    --db "$db" \
    --out ".scratch/nsh-migration/runs/ts-offline-migration/$name"
done
```

## Output layout

The output directory mirrors the runtime layout from `data-contract.md`, plus one report file the TS store ignores.

```text
<out>/
  current.json                       {"schemaVersion":1,"generation":<n>}
  generations/<zero-padded generation>/state.json
  blobs/sha256/<two hex>/<remaining hash>
  migration-report.json              counts, converted/folded/unconverted tables, blob hashes
```

State JSON is one object with `schemaVersion: 1`, `generation`, and arrays `items`, `versions`, `blocks`, `passages`, `agentCitations`, `readingEvents`, `todayOverrides`, `notes`, `noteRevisions`, `noteLinks`, `tags`, `tagAliases`, `tagAssignments`, `tagAuditRows`, `tagMerges`, `relations`, `relationCitations`, `relationDismissals`, `agentTasks`, `readingRecommendations`, `tagDeleteProposals`, `summaries`, `summaryClaims`, `chatMessages`, `chatCitations`, `savedViews`, and `settings`. Keys are sorted and the encoding is UTF-8, so reruns produce identical bytes. The report carries no timestamps and no absolute paths, for the same reason.

## Mapping

Field names follow the concurrent TS types in `nsh/src/core/types.ts` where the legacy columns allow it. Primary keys become `id`, except passages and agent citations whose legacy identity is a resource. Ranges are the legacy half-open Unicode scalar offsets, renamed `startChar`/`endChar` to `startRune`/`endRune`. Ordering inside each array is deterministic and documented here so a verifier can diff without guessing.

| LibraryStateV1 | Source | Notes |
| --- | --- | --- |
| `items[]` | `content_items` by `content_id` | Every column preserved, including nullable timestamps and `currentVersionId`. |
| `versions[]` | `content_versions` by `content_id, ordinal` | `extraction_state` becomes `state`. `failureCode`/`failureMessage` carried as extra fields. Empty hash and size stay empty for failed versions. |
| `versions[].aliases[]` | `content_version_aliases` | Folded per version, sorted. No separate V1 collection. |
| `blocks[]` | `text_blocks` by `version_id, block_index` | `block_index` becomes `ordinal`. |
| `passages[]` | `passages` and `highlights`, by `created_at_ms, resource_id` | Merged with a `kind` discriminator (`passage` or `highlight`). The TS `Passage` type declares this optional field. Identity is `resourceId` in both tables. |
| `agentCitations[]` | `summary_citations` by summary, claim ordinal, ordinal | Matches the legacy `ReaderSnapshot.agentCitations` source. `resourceId` is the summary resource, `createdAtMs` is the summary creation time, `claimText` comes from `summary_claims`. Provenance fields declared on the TS type: `claimOrdinal`, `ordinal`, `summaryVersion`, `agentId`, `modelId`, `language`, `partial` (int to bool), `coverage`. |
| `readingEvents[]` | `reading_events` by `at_ms, event_id` | `archived` and `shortlisted` convert from 0/1 ints to booleans. |
| `todayOverrides[]` | `today_overrides` by `position, content_id` | Verbatim. |
| `notes[]` | `notes` by `created_at_ms, note_id` | Verbatim. |
| `noteRevisions[]` | `note_revisions` by `note_id, revision` | Verbatim. |
| `noteLinks[]` | `note_links` by `note_id, resource_id` | Enriched like the legacy Go read path. A link to a passage or highlight carries that anchor's content, version, block, quote, range, and page, plus `kind`. A link to any other resource (for example a content item) carries empty anchor fields and `startRune`/`endRune` 0. `kind` comes from the `resources` registry when present. |
| `tags[]` | `tags` by `tag_id` | `merged_into` and `merged_at_ms` preserve merge lineage. |
| `tagAliases[]` | `tag_aliases` by name | Old names keep their origin and merge provenance. |
| `tagAssignments[]` | `tag_assignments` by assignment | Resource, origin, reason, task and merge provenance are preserved. |
| `tagAuditRows[]` | `tag_audit` by row | Audit rows keep actor, action, before/after names, counts and timestamps. |
| `tagMerges[]` | `tag_merges` by `merge_id` | Moved/duplicate counts and undo/supersession timestamps are preserved. |
| `relations[]` | `relations` by `relation_id` | Directed endpoints, version ids, rationale, evidence, origin, status and task id are preserved; pairs are never sorted. |
| `relationCitations[]` | `relation_citations` by relation, side, ordinal | The side (`from`/`to`) and the exact range are preserved. |
| `relationDismissals[]` | `relation_dismissals` by relation | Dismissal history is preserved. |
| `agentTasks[]` | `agent_tasks` by `created_at_ms, task_id` | `first_result_ms` becomes elapsed `firstResultAtMs` with the documented rule; `runtime_provider`/`runtime_model` win over `provider`/`model` when set. `runtime_response_model` has no V1 field and is empty in every preserved row. |
| `tagDeleteProposals[]` | `tag_delete_proposals` by `created_at_ms, proposal_id` | Pending and resolved agent delete proposals keep their task, tag name, reason and resolution time. The new UI does not offer proposals yet, but the record is not dropped. |
| `readingRecommendations[]` | `reading_recommendations` by `status, created_at_ms, recommendation_id` | Suggested and dismissed rows preserve the task, reason, timestamps and the dismissal time. The new UI does not yet show Agent recommendations, but the record is not dropped. |
| `summaries[]` and `summaryClaims[]` | `summaries` and `summary_claims` | Summaries keep their resource, task, version and partial flags; claims keep ordinal, coverage and text. Summary citations also feed `agentCitations[]` for the Reader snapshot. |
| `chatMessages[]` | `chat_messages` by `created_at_ms, message_id` | User and assistant turns keep task, agent, model and language provenance. |
| `chatCitations[]` | `chat_citations` by message, ordinal | The exact range is preserved. |
| `savedViews[]` | `saved_views` by `view_id` | Names, filters, sort and pin timestamp are preserved; tag filters stay orphan-tolerant. |
| `settings[]` | `settings` by `key` | Values are preserved verbatim, including Agent disclosure and defaults. |

URLs are preserved verbatim. The converter does not rewrite fixture ports or any other text. Normalization of generated fields belongs to the comparison layer, not to a lossless converter.

## Validation and fail-closed behavior

The source opens with `mode=ro`. Before anything is written, the converter checks all of the following and stops on the first failure, leaving any previous valid output in `--out` byte-for-byte untouched.

- `PRAGMA integrity_check` returns `ok` and `foreign_key_check` returns no rows.
- `schema_migrations` is exactly `[1,2,3,4,5]`. A newer schema fails closed with an unsupported-schema error. An older or gapped history fails the same way.
- Every mapped table exists with exactly the schema-5 column set. A missing or extra column is a schema mismatch error, not a silent skip.
- Hash fields are empty or 64 lowercase hex. Empty means size 0. The same hash never carries two sizes.
- Every referenced blob exists under the blobs root, hashes to its name, and matches the size recorded in the database.
- Ranges satisfy `0 <= start < end`, pages are positive when present, ordinals and block indexes are sane, and boolean columns hold only 0 or 1.
- Every passage, highlight, and agent citation quote equals the normalized blob slice at its range, decoded as UTF-8. The check runs when the version has a normalized blob. A citation or passage naming an unknown version fails.

Publish order after validation is blobs, then `state.json`, then `migration-report.json`, then `current.json` last. Each file lands by temporary-file rename in its own directory. A rerun finds identical blobs already in place, rewrites identical JSON, and converges to the same bytes. `--out` must not contain the source database, and an explicit `--blobs-root` must not sit inside `--out`.

## Unconverted tables

Nothing unmapped disappears quietly. Each run lists tables in the report under `converted`, `folded`, `validatedOnly`, or `unconverted` with row counts, and prints the unconverted names on stdout. A table the converter has never seen lands in `unconverted` with reason `unknown table; no schema-5 mapping defined` and also in `unknownTables`. All nine preserved databases carry the same 39 tables and produced the same 9 unconverted names. Folded sources are reported inside `converted` with a `foldedInto` field; the separate `folded` list is empty.

- `validatedOnly`: `schema_migrations` (proves version 5).
- Derived: `search_chunks` and its FTS5 shadow tables (`search_chunks_config`, `search_chunks_content`, `search_chunks_data`, `search_chunks_docsize`, `search_chunks_idx`) are rebuilt from blocks. `resources` is the legacy resource-kind registry; every owning record carries its own id and kind, so the registry has no durable state of its own.
- `tag_pins` is empty in every preserved copy; the new Tag list has no pin ordering. Tag delete proposals now convert into `tagDeleteProposals`.
- `agent_task_inputs`: three rows, all in `agent-summary-chat-bl2-agent-pi`. Their questions duplicate a `chat_messages` user turn and the one selection lies inside the preserved block. They are not replayed because the app's Agent task history reads results, not past prompts. The prompt snapshot is not durable user state.

The proof run leaves these 9 unconverted names plus `schema_migrations` (validated only) in `migration-report.json` for every library; it never calls them converted.

## Verification

Unit tests (`tools/migration/test_legacy_sqlite_to_json.py`, 8 tests, all passing) drive the CLI against synthetic schema-5 fixtures. They cover a full conversion with an astral-plane character in the ranges, pointer and blob publication, byte-identical rerun, unknown-table reporting, newer-schema fail-closed with previous output untouched, tampered-blob fail-closed with previous output untouched, quote-mismatch fail-closed with no pointer written, and the current Tag/Relation/Agent/saved-view/settings collections.

`tools/migration/verify_offline_migration.py` is the rerunnable acceptance proof, and `tools/migration/validate_generations.ts` opens each output through the real `GenerationStore`. The verifier copies every preserved database and blob tree into a backup, verifies every hash, converts the backup twice, asserts byte-identical trees, compares the opened store counts with the converter report, tampers a referenced blob to prove the converter fails closed without touching the previous output, and interrupts a newer generation to prove recovery to the last valid generation. All nine libraries pass:

```
$ python3 tools/migration/verify_offline_migration.py
PASS agent-summary-chat-bl2-agent-pi          items=1     rollback=2->1
...
libraries: 9 failed: 0
```

Source SHA-256 values before and after are identical. Totals across the nine runs: 1039 items, 1040 versions, 21647 blocks, 34 passages, 51 agent citations, 235 reading events, 2 today overrides, 5 notes, 5 note revisions, 2 note links, 15 agent task rows, 3 reading recommendations and 3 tag delete proposals per the extended mapping, and 71 distinct blobs per-run summed (2,839,420 bytes). The report is `.scratch/nsh-migration/runs/offline-migration-proof/verification.json`.

| Preserved copy | Items | Versions | Blocks | Passages | Agent citations | Events | Notes | Revisions | Links | Blobs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| agent-summary-chat-bl2-agent-pi | 1 | 1 | 20 | 0 | 45 | 9 | 2 | 2 | 0 | 2 |
| capture-inbox-bl2-capture | 2 | 2 | 20 | 0 | 0 | 1 | 0 | 0 | 0 | 2 |
| corpus-acceptance-bl-corpus-1 | 25 | 25 | 20429 | 0 | 6 | 9 | 1 | 1 | 0 | 45 |
| legacy-perf-1000 | 1000 | 1000 | 1000 | 31 | 0 | 201 | 0 | 0 | 0 | 2 |
| library-views-bl2-library | 2 | 2 | 32 | 0 | 0 | 0 | 0 | 0 | 0 | 4 |
| notes-selections-bl2-notes | 1 | 1 | 20 | 3 | 0 | 2 | 2 | 2 | 2 | 2 |
| reader-controls-bl2-reader | 1 | 1 | 20 | 0 | 0 | 7 | 0 | 0 | 0 | 2 |
| relations-tags-bl2-relations-pi | 5 | 6 | 74 | 0 | 0 | 4 | 0 | 0 | 0 | 8 |
| today-queue-bl2-today | 2 | 2 | 32 | 0 | 0 | 2 | 0 | 0 | 0 | 4 |

## Resolved TS compatibility issues

The first validator run accepted 5 of 9 outputs. Two real contract gaps were fixed in the TypeScript store:

1. Non-succeeded versions now accept empty original and normalized hashes with size 0. Succeeded versions still require 64-hex hashes and valid blobs. Failure codes, messages, and nullable finalization times are typed.
2. `NoteLinkRecord` now supports non-anchor resource links. Content-item links carry no passage anchor and use a zero range. Passage and highlight links retain their complete anchors.

The TypeScript types also declare passage `kind`, Agent citation provenance, version failure fields, and nullable finalization times. These are checked rather than silently ignored. Parent verification now passes all nine outputs through `validateLibraryState` and `GenerationStore.open`. See `.scratch/nsh-migration/logs/ts-parent-nine-validation-clean.log`.

`chat_citations` and `relation_citations` now convert into their typed collections.

## Remaining acceptance gaps

- The operator's real library was never opened. The preserved corpus copy holds 25 items; a real operator library remains a separate, read-only step the operator must authorize.
- Search rebuild from converted blocks is TS-side work. The converter reports the FTS tables unconverted by design.
- The app does not import a legacy database at launch. Conversion is an explicit offline step, so there is no in-app migration banner or automatic backup.
