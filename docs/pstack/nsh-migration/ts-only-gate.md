# Pure TSX compatibility gate

## Operator requirement

On 2026-12-10, the operator changed the production mode to NSH TSX only. Rust and mixed mode are no longer acceptable for new production work. The existing mixed implementation remains local history and a comparison artifact. It is not deleted before a replacement passes the same behavior checks.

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

The requirements need one of these changes before production can continue:

- Allow a native module for SQLite and PDF while TSX owns the UI. This is the already verified mixed path.
- Keep pure TSX and approve a new durable data format plus a separate PDF compatibility plan. This needs a new acceptance matrix and cannot claim schema-5 parity.

No new Rust production work is authorized under the latest instruction. No existing runtime is deleted while this gate is blocked.
