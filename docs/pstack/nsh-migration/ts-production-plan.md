# Pure TypeScript production plan

> Status: implemented and accepted at 0098028; the Rust source was removed at a12bfab. This plan is kept as the design record.

## Goal

The operator selected option 2 on 2026-12-10. The application runtime will use TypeScript and TSX only. Rust, Go, MyGo, React WebView, and Node sidecars are excluded. Offline migration and verification tools may use other languages because they do not ship in the app runtime.

## Measured prerequisites

The throwaway probe at `.scratch/nsh-migration/ts-only-probe` proved all three blocking paths on the real macOS NSH runtime:

- Copy-on-write JSON generations recover the latest valid state after pointer and state corruption. `JSON_GENERATION_RECOVERY=ok`.
- `@mozilla/readability` plus LinkeDOM extracts 1,411 characters from the preserved HTML fixture. Logs: `ts-readability-test-final-3.log` and `ts-readability-macos-final-3.log`.
- `pdfjs-dist` extracts 7,359 characters from the accepted PDF fixture. Logs: `ts-pdfjs-test-final.log` and `ts-pdfjs-macos-final.log`.

These are fixture checks, not full corpus acceptance.

## Data shape

The durable format is versioned JSON plus content-addressed blobs. It is not SQLite schema 5.

```text
LibraryStateV1(
  schemaVersion: 1,
  generation: integer,
  items: ContentItem[],
  versions: ContentVersion[],
  blocks: TextBlock[],
  passages: Passage[],
  agentCitations: AgentCitation[],
  readingEvents: ReadingEvent[],
  todayOverrides: TodayOverride[],
  notes: Note[],
  noteRevisions: NoteRevision[],
  noteLinks: NoteLink[]
)
```

Later slices add typed collections for Tags, Relations, Agent tasks, and saved views. Unknown newer schema versions fail closed. IDs keep their existing prefixes. Ranges remain half-open Unicode scalar offsets. Quotes are derived from the normalized blob at commit time.

Two storage shapes were considered:

1. One `library.json` replaced after every command. This is smaller but mixes every write in one file and approaches the NSH 8 MiB write limit.
2. Copy-on-write generations under `generations/<n>/state.json`, followed by an atomic `current.json` pointer rename. This gives multi-record transactions, rollback, and deterministic recovery.

Option 2 is selected. A single-writer service serializes commands. Each command clones state, writes blobs and the next generation, then moves the pointer. Startup ignores stale temporary files, validates the pointer, and scans generations newest first when recovery is needed. Unreferenced blobs are garbage. Previous valid generations provide rollback evidence.

Legacy SQLite conversion is an offline tool. It reads a preserved database copy and emits `LibraryStateV1` plus blobs. The app never opens SQLite.

## TypeScript modules

- `src/core/types.ts`: branded IDs, durable records, command inputs, snapshots.
- `src/core/store.ts`: generation persistence, recovery, command serialization, blobs.
- `src/core/ingest.ts`: canonical URLs, HTML and PDF extraction, normalized blocks.
- `src/core/service.ts`: the public operations used by `src/api/reader-core.ts`.
- `src/core/structured-clone.ts`: the PDF.js loopback worker clone.
- `src/api/reader-core.ts`: the existing TSX-facing contract. No native module import.
- `vendor/`: generated PDF.js and Readability bundles with licenses and declarations.

The API keeps the current TSX call shapes where practical. Any test-only bridge must stay in headless tests. Production code has no mock fallback.

## Vendor generation

A rerunnable generator must produce and verify every vendor file. Do not edit generated bundles without changing the generator.

PDF.js 6.5.438 uses in-process workers. The QuickJS compatibility patch removes WeakMap method self-assignments and the `Function.prototype.toString` replacement, and ignores Core-JS writes to read-only native properties. A local `structuredClone` preserves TypedArray and object structure. PDF text extraction uses an unbounded `viewBox` because the legacy extractor retains characters outside the page bounds. Text items join with newlines and trim trailing whitespace.

Readability uses `@mozilla/readability` and LinkeDOM, bundled by esbuild. The extractor parses the article HTML again and forms blocks from `p`, heading, quote, pre, and list elements. It collapses whitespace inside each block and joins blocks with two newlines. This matches the preserved 1,411-character HTML fixture.

The generator copies license texts and versions. Raw PDF fixtures and corpus text stay outside git.

## Delivery order

1. Pure TS store, ingestion, and the existing reader-core API in one owner lane.
2. Headless and real macOS capture, version, selection, citation, reading, projection, and Notes regression checks.
3. Offline legacy conversion and normalized comparison.
4. Tags, Relations, native PDF picker, and full product journeys.
5. Real packaged Pi/fx, full corpus, accessibility, themes, performance, and final deletion in one wave.

The Rust source was removed at a12bfab after its TS replacement passed equivalent checks. New production code must not import `reader-core` or any `nsh_core` module.
