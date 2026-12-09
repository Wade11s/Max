# Data compatibility contract

## Locations

The legacy default data directory is `${homeDir}/Library/Application Support/Max Reader`, derived from MyGo `PathUserData` joining the user config directory with the application name.

NSH 0.8.1 resolves `nsh.json` `"dataDir"` through `nsh_engine::resolve_data_dir`. Set it to `${homeDir}/Library/Application Support/Max Reader` so the new app opens the same location. Do not accept the NSH default under `com.max.reader`.

`MAX_READER_DATA_DIR` remains the isolated-run override. Every verification launch must set it to a new scratch directory. No test may use the default location.

The compatibility layout is:

- `reader.db` at schema version 5.
- `blobs/sha256/<two hex digits>/<remaining hash>` for content-addressed original and normalized bytes.
- `blobs/tmp` for partial files that startup can remove.
- The Agent work directory remains adapter-specific and is never evidence or a source of domain truth.

## Opening an existing database

1. Acquire the single-instance lock and verify the data directory is the intended path.
2. If a pending migration is required, copy the database and its rollback metadata before changing anything. Preserve file permissions and fail if the backup cannot be verified.
3. Open with foreign keys enabled. Refuse a schema version newer than 5.
4. Apply each missing legacy migration in one transaction, including its `schema_migrations` row.
5. Check guarded row counts before committing every write. Roll back the whole batch on any mismatch.
6. Reconcile interrupted tasks, queued work, temporary blobs, and derived search rows without creating duplicate artifacts.
7. Run `PRAGMA foreign_key_check` and `PRAGMA integrity_check` on verification copies.

A version 5 database needs no format migration. The migration path still needs tests for versions 1 through 4, a newer-version refusal, a forced failure, and rollback restoration.

## Rollback

Keep the verified backup until the new store opens and all migration checks pass. On any failure, close the new connection and restore the backup atomically. A second attempt must reach the same end state without duplicating migration rows or artifacts.

Use copies of isolated legacy app databases for rehearsal. Keep raw copies outside git because their corpus text has redistribution limits.

## Comparison

Read both databases with SQLite `mode=ro`. Compare all user tables and semantic foreign keys. Normalize generated identifiers, timestamps, local fixture ports, and performance durations explicitly. Do not drop table rows, citation offsets, version direction, provenance, or audit history to make a comparison pass.
