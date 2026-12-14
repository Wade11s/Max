# Pure TypeScript prerequisite evidence

## Goal

Determine whether a pure TypeScript/TSX NSH runtime can support the new JSON store, HTML extraction, and PDF extraction before production implementation begins.

## Results

All three probes passed on the real macOS NSH runtime. The probe is throwaway code under `.scratch/nsh-migration/ts-only-probe`.

| Path | Result | Evidence |
|---|---|---|
| JSON generation recovery | PASS | `JSON_GENERATION_RECOVERY=ok` after pointer and state corruption; `ts-json-store-test.log`, `ts-json-store-macos.log` |
| HTML readability | PASS, 1,411 characters | Exact preserved fixture match; `ts-readability-test-final-3.log`, `ts-readability-macos-final-3.log` |
| PDF text | PASS, 7,359 characters | Exact accepted fixture match; `ts-pdfjs-test-final.log`, `ts-pdfjs-macos-final.log` |

The original runtime probe also confirmed `FS_READ=fs-ok` and `WASM_TYPE=undefined`. The production path therefore avoids WebAssembly entirely.

## PDF.js compatibility changes

The probe uses PDF.js 6.5.438 with the main and worker bundles included in the app. QuickJS compatibility requires these changes:

- Remove WeakMap method self-assignments.
- Remove the `Function.prototype.toString` replacement.
- Ignore Core-JS writes to read-only native properties.
- Install a local structured clone for the loopback worker.
- Use an unbounded text `viewBox` to preserve characters outside page bounds, matching the legacy extractor.

The default PDF.js view box returned 4,880 characters because it clipped the fixture. The unbounded view box restored all text. Joining text items with newlines and trimming the final whitespace produced exactly 7,359 characters.

## Readability compatibility changes

`@mozilla/readability` and LinkeDOM are bundled with esbuild. The first text-only attempt lost block boundaries and included source line wraps. Parsing the Readability HTML again and reading block elements restored the expected three paragraphs. Collapsing whitespace inside each block produced exactly 1,411 characters.

## Limits

These are fixture results only. Full corpus parity, long PDF behavior, production transactions, UI behavior, offline SQLite conversion, and packaged acceptance remain open. The vendor generator must reproduce every patch and license file before production use.
