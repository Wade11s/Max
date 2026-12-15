# Max Reader

A local-first macOS reader built as a native NSH app in TypeScript and TSX. It
keeps documents, versions, reading history, Notes, Tags, Relations, saved views
and Agent results on this Mac. There is no account and no sync.

## Runtime

- NSH 0.9.0 hosts the native AppKit window and runs the TSX bundle.
- `nsh/src/core/` owns the JSON generation store, ingestion, domain commands and
  projections. A single writer publishes `current.json` after each validated
  command; blobs are content addressed under `blobs/sha256/`.
- `nsh/src/agent/` runs Pi through its RPC protocol and fx through ACP v1. Both
  are external provider binaries; they are not bundled and there is no Node
  sidecar.
- PDF.js and Readability are vendored under `nsh/vendor/` with their licenses.
- Go, MyGo, React, WebView and the comparison Rust crate were removed after the
  TypeScript takeover. Git history keeps them for provenance.

The runtime data directory is `~/Library/Application Support/Max Reader`.
`MAX_READER_DATA_DIR` points verification launches at isolated scratch stores.
The app never opens SQLite; a preserved schema-5 database is an offline
migration input only.

## Develop

```bash
cd nsh
nsh check
nsh build
nsh test                       # configured headless tests
nsh package --target macos --out ../build/nsh
```

Repository verification:

```bash
tools/verify/run_nsh_tests.sh                  # every headless file, fresh store
tools/verify/run_nsh_tests.sh --target macos   # real macOS host journeys
tools/verify/corpus_acceptance.py              # 20-item corpus twice and anomalies
python3 tools/migration/verify_offline_migration.py
tools/verify/acceptance.sh                     # final packaged acceptance
```

## Documents

- [Migration frame and done predicate](docs/pstack/nsh-migration/frame.md)
- [Data compatibility contract](docs/pstack/nsh-migration/data-contract.md)
- [Offline SQLite migration](docs/pstack/nsh-migration/ts-offline-migration.md)
- [Equivalence matrix](docs/pstack/nsh-migration/equivalence-matrix.md)
- [Decision log](docs/pstack/nsh-migration/decisions.tsv)
- [Design system](DESIGN.md)
- [Product requirements](docs/pstack/personal-reader-v1/requirements.md)
