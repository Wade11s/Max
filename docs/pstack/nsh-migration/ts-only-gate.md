# Pure TSX compatibility gate

> Status: resolved. The operator chose pure TypeScript/TSX, the corpus and packaged acceptance closed, and the Rust comparison code was removed at a12bfab.

## Operator requirement

On 2026-12-10, the operator changed the production mode to NSH TSX only. Rust and mixed mode are no longer acceptable for new production work. The mixed comparison implementation was removed at a12bfab after the replacement passed the behavior checks.

## Measured runtime facts

The throwaway probe at `.scratch/nsh-migration/ts-only-probe` uses no Rust crate and no native dependency. Its `nsh.json` declares only application, window, process environment, and file capabilities.

The following checks ran with an isolated `HOME` and file root:

```sh
nsh check
nsh test App.test.tsx
nsh test App.test.tsx --target macos --foreground
```

The headless and real macOS app runs printed:

```text
FS_READ=fs-ok
WASM_TYPE=undefined
```

Logs:

- `.scratch/nsh-migration/logs/ts-only-probe-check-3.log`
- `.scratch/nsh-migration/logs/ts-only-probe-runtime-3.log`
- `.scratch/nsh-migration/logs/ts-only-probe-macos-app.log`

The generated declarations expose `fs/promises` with byte and UTF-8 file reads and writes. They do not expose SQLite or WebAssembly. The documented standard modules are `buffer`, `console`, `crypto`, `fs/promises`, `net`, `os`, `path`, `process`, `url`, `websocket`, and `zlib`. Other bare packages do not load at run time.

## Compatibility verdict

**BLOCKED.** Pure TSX can render the app and use files. The current NSH 0.8.1 runtime cannot run the SQLite and PDFium implementations used by the migration because they require WebAssembly or native code. This prevents a pure TSX implementation from satisfying both existing requirements:

1. Open, migrate, and write the legacy schema-5 SQLite database.
2. Extract and render PDF text with legacy-compatible results.

A subprocess SQLite or PDF helper would violate the TSX-only and no-sidecar constraints. Moving to a new JSON format would change the data contract rather than migrate it. A new PDF text format or a reduced PDF parser would change behavior. None is a compatible implementation of the current goal.

## Decision needed

The operator selected option 2 on 2026-12-10. The application runtime will use TypeScript and TSX only. The durable format changes to JSON generations, and legacy SQLite moves to offline conversion. PDF.js supplies the new PDF path. Subsequent real macOS probes passed JSON recovery, the 1,411-character HTML fixture, and the 7,359-character PDF fixture.

See `ts-production-plan.md` for the production contract. Full corpus and packaged acceptance closed at 5bd851d (see `evidence/acceptance.md`). No new Rust production work is authorized; the Rust comparison source was removed at a12bfab.
