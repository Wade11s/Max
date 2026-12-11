# Operator library conversion

The operator authorized a read-only migration of the real library. The legacy
database at `~/Library/Application Support/Max Reader/reader.db` has schema 5,
passes `integrity_check`, and contains zero content items. The JSON generation
store beside it is a test store with one fixture item, not a legacy library.

The database and its blob directory were copied to
`.scratch/nsh-migration/runs/operator-library/`, converted, and opened through
the real TypeScript store.

```
$ sqlite3 -readonly <real reader.db> "pragma integrity_check; select group_concat(version) from schema_migrations; select count(*) from content_items;"
ok
1,2,3,4,5
0
$ shasum -a 256 <real reader.db>   # before and after
49a09b251cc98c7f55e6701f84670b1b2a6770496211706e6534c6158129dda4
$ python3 tools/migration/legacy_sqlite_to_json.py --db <copy>/reader.db --out <copy>/store
counts: items 0, versions 0, blocks 0, relations 0, tags 0, agentTasks 0
$ bun tools/migration/validate_generations.ts <copy>/store
{"ok":true,"generation":1,...}
```

The source hash is unchanged. There was no real content to preserve, so this
closes the access request but does not prove a populated operator library. The
nine preserved libraries remain the populated conversion evidence.
