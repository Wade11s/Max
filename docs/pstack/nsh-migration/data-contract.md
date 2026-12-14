# Data compatibility contract

## Runtime format

The pure TypeScript app uses versioned JSON generations and content-addressed blobs. It does not open SQLite. `reader.db` is a legacy offline migration input, not a runtime file.

The data directory remains `${homeDir}/Library/Application Support/Max Reader`. `MAX_READER_DATA_DIR` overrides it for verification. Every test launch uses a new scratch directory and never the operator's real data.

The runtime layout is:

- `current.json` with `schemaVersion: 1` and the active generation.
- `generations/<zero-padded generation>/state.json` with the complete `LibraryStateV1` snapshot.
- `blobs/sha256/<two hex digits>/<remaining hash>` for original and normalized bytes.
- Temporary files ending in `.tmp`, which are not valid committed state.

`LibraryStateV1` contains typed arrays for items, versions, blocks, passages, Agent citations, reading events, Today overrides, notes, note revisions, note links, Tags and their audit/merge records, Relations and their evidence/dismissals, Agent tasks, Agent reading recommendations, Tag delete proposals, summaries and claims/citations, chat messages/citations, saved views, and settings. Later schema changes require an explicit version and migration. Unknown newer versions fail closed.

Saved-view names use legacy SQLite ASCII `NOCASE` identity. Their tag filters intentionally have no foreign key, so a deleted Tag leaves a valid orphaned filter that matches no assignments. `review.stale_days` is read with the legacy 1–365 validation and 30-day fallback. Agent disclosure and defaults use the existing settings keys. Legacy `first_result_ms` is elapsed time and converts to `firstResultAtMs = startedAtMs + first_result_ms` only when it is positive.

## Commands and recovery

1. Serialize all writes through one TypeScript store owner.
2. Clone the current state and validate the complete command before publishing it.
3. Write new blobs to temporary files and rename them into content-addressed locations.
4. Write the next generation and validate its schema and generation number.
5. Atomically replace `current.json`. Keep the previous valid generation for rollback evidence.
6. On open, validate the pointer and its generation. If either is missing or invalid, scan generations newest first and publish the newest valid pointer.
7. Refuse to treat temporary files or unreferenced blobs as committed state.

Duplicate commands converge to the same state. Retrying extraction creates a new immutable version. Any validation failure aborts the command before the pointer moves.

## Offline legacy conversion

The conversion tool reads preserved SQLite copies with `mode=ro` and emits JSON generations plus the corresponding blobs. It never writes the source database. Preserve original IDs, timestamps, immutable versions, citations, reading history, note revisions, provenance, and relation direction. Normalize only documented generated fields such as local fixture ports.

Keep raw database copies and corpus text outside git. Commit the converter, hashes, normalized facts, and test reports.

## Comparison and rollback

Compare normalized offline facts rather than SQLite schemas. Verify item counts, version ordinals, normalized blob hashes, block spans, citation ranges, event history, notes, and all provenance. Repeat conversion to prove idempotency. A forced bad read or invalid output must leave the source bytes and the previous valid generation untouched.
