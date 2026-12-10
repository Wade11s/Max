# Pure TypeScript slice 1 API

Goal. The smallest production unit of the pure TS rebuild: capture to immutable version to Reader snapshot to saved selection to matching Agent citation, on the JSON generation store. No Rust, Go, MyGo, React WebView, or Node sidecar ships in the app runtime. This document records the contract the TS owner landed; the parent integrates the shell and app tests.

## Implemented operations

`nsh/src/api/reader-core.ts` keeps the existing TSX call shapes and backs them with `ReaderService` (`nsh/src/core/service.ts`), serialized through a single queue over the generation store (`nsh/src/core/store.ts`).

```ts
open(dataDir): Promise<OpenReport>                       // schemaVersion 1
captureUrl(rawUrl): Promise<CaptureOutcome>              // duplicate capture is idempotent
capturePdf(bytes, fileName): Promise<CaptureOutcome>     // duplicate by original hash
listItems(): Promise<ItemSummary[]>                      // at most 30, newest acquired first
readerSnapshot(itemId): Promise<ReaderSnapshot>          // at most 120 blocks, 50 anchors each side
saveSelection(input): Promise<SelectionOutcome>
saveAgentCitation(input): Promise<SelectionOutcome>
retryVersion(itemId): Promise<CaptureOutcome>            // always a new ordinal+1
readingCommand({ action: "open" }): Promise<ReaderSnapshot> // reading state, triage timestamp, and one event
```

Behavior mirrors the legacy Rust core: canonical URL and alias duplicate lookup before fetching, duplicate by original-content hash for PDFs, immutable versions, stale-version and out-of-block ranges fail closed (`conflict`/`invalid`), quotes are sliced from the normalized blob at commit time and cross-checked against the block slice. `retryVersion` re-fetches the item's canonical URL with `forceNewVersion`; old versions stay selectable. Before `open`, calls fall back to `MAX_READER_DATA_DIR` when set, matching the old bridge, otherwise they reject with `invalid: ReaderCore.open must succeed before other calls`.

Not implemented in this slice, failing closed with code `not_implemented` and never returning invented data: reading actions other than `open`, `todaySnapshot`, `moveTodayItem`, `hideTodayItem`, `unhideTodayItem`, `timelineSnapshot`, `insightsSnapshot`, `saveNote`, `notesSnapshot`, `linkNoteToPassage`.

Errors are `CoreError` instances with a stable `code` (`invalid`, `conflict`, `not_found`, `store`, `not_implemented`, plus ingest codes such as `missing_body`, `restricted`, `pdf_failed`) and a `code: message` string.

## Data contract

`LibraryStateV1` (`nsh/src/core/types.ts`): `schemaVersion: 1`, monotonically increasing `generation`, and `items`, `versions`, `blocks`, `passages`, `agentCitations`, `readingEvents`, `todayOverrides`, `notes`, `noteRevisions`, `noteLinks`. Layout under the data directory: `current.json` pointer, `generations/<8-digit>/state.json`, `blobs/sha256/<2>/<62>`. A commit clones state, mutates the draft, validates it, writes the next generation, then renames the pointer. Startup trusts a valid pointer, otherwise scans generations newest first, rewrites the pointer to the latest valid generation, and ignores stale temporaries. An unknown newer schema fails closed with `newer_schema`; if generation directories exist but none validates, open fails instead of discarding data. IDs keep legacy prefixes (`ci_`, `cv_`, `tb_`, `rs_`, `tk_`, `ev_`, `nt_`) with 26-char tails. Ranges are half-open Unicode scalar offsets; block text is derived from the normalized blob, never stored twice.

Two shapes from the offline converter (`ts-offline-migration.md`) are part of the contract:

- Failed versions. `state` other than `succeeded` may carry an empty `originalHash`/`normalizedHash` with size 0 for a stage that produced no blob (a failed version may still carry a real original hash). Succeeded versions always require 64-hex hashes. `finalizedAtMs` is `number | null`; `failureCode`/`failureMessage` are optional extras.
- Note links. Anchor links (`kind` `passage`/`highlight`) carry the full anchor. Non-anchor links (for example `kind: "content_item"`, where `resourceId` is the item) carry empty `contentId`/`versionId`/`blockId`/`quote` and a zero range. The validator branches on that shape.

Optional extras the converter preserves are declared on the TS types: `Passage.kind` (passage vs highlight after the merge) and Agent citation provenance (`claimOrdinal`, `ordinal`, `summaryVersion`, `agentId`, `modelId`, `language`, `partial`, `coverage`). The validator type-checks them when present and the store's JSON round-trip preserves them.

## Ingestion

- HTML: restricted-page markers first, then the vendor Readability+LinkeDOM bundle. Blocks come from `p`, `h1`-`h3`, `blockquote`, `pre`, `li` elements (kinds by tag), whitespace collapses per block, blocks join with two newlines, then the legacy sanitize and quality gates run. The preserved HTML fixture extracts to exactly 1,411 runes in 3 paragraphs with the legacy anchors `html-0000-8ef984c5`, `html-0001-b9771057`, `html-0002-a098e6bf`.
- PDF: PDF.js 6.5.438 legacy build in-process (local `structuredClone` loopback from the probe). Per page, text items join with newlines, then the legacy sanitize runs (this reproduces the measured fixture exactly: 7,359 runes, one page-1 block, anchor `pdf-0000-56c36e93`). The worker carries the unbounded `viewBox` patch.
- Canonical URLs, sanitize, quality checks, and block anchors are ports of the Rust rules, including tracking-parameter stripping, x.com/twitter and arXiv aliases, and the concatenated-text and encoding gates.

## Vendor generation

`tools/migration/prepare_ts_vendors.py` is the only way vendor files are produced. It reads a pinned npm install (default `.scratch/nsh-migration/ts-pdf-vendor`; `--bootstrap` reinstalls the pinned versions), applies the three measured QuickJS patches plus the worker `viewBox` patch to the PDF.js legacy bundles (each patch must match exactly once or generation fails), bundles the embedded Readability entry with esbuild, copies licenses, writes declarations, and emits `VENDOR-MANIFEST.json` with sha256 of every output. `--check` regenerates to a temp directory and diffs. The patched `pdf.mjs`/`pdf.worker.mjs` are byte-identical to the measured probe vendor. Generated files live in `nsh/vendor/` and are ignored by git, because the generator reproduces them from the pinned npm install. Run `python3 tools/migration/prepare_ts_vendors.py --bootstrap` once, then `python3 tools/migration/prepare_ts_vendors.py` before the first build in a fresh checkout. `python3 tools/migration/prepare_ts_vendors.py --check` fails when the local vendor files do not match the generator. No corpus text or original PDFs are committed.

`nsh/nsh.json` has no `dependencies`, so production builds compile no Rust. Two capability additions: `MAX_PDF_FIXTURE` in the process env list (parity test only) and `homeDir: true` (grants the `homedir()` string, no file access; tests root their stores under the granted data directory).

## Deviations from the Rust behavior

- Parser IDs are new strings (`mozilla-readability/0.6.0+linkedom/0.18.15+nsh-ts/v1`, `pdfjs-dist/6.5.438-legacy+nsh-ts/v1`); sanitizer stays `nfc-text/v1`.
- HTML block kinds come from tags, where Rust guessed from text prefixes after its extractor. Extracted texts and anchors match on the measured fixture; kinds can differ on exotic pages.
- HTML bytes decode as UTF-8 lossy; there is no charset detection.
- Fetch uses the runtime `fetch` with a 30s total abort that covers the body, a streamed 25 MiB cap, and at most five redirects, matching the legacy limit. A declared oversize content length rejects before the read. A response without a stream and without a content length is still loaded before the size check.
- Retrieval timestamps use `Date.toISOString()` (`Z`) where Rust emitted `+00:00`.
- SHA-256 is a bundled pure-TS implementation (NSH has no portable sync digest); output is identical.
- NSH `writeFile` caps at 8 MiB, so a single blob over that size fails closed with a store error.
- The vendor Readability entry returns kinded blocks plus `content` (the probe returned plain strings and no `content`); block texts are unchanged. The bundle is byte-stable for a given checkout layout because esbuild embeds cwd-relative paths.

## Verification

```bash
python3 tools/migration/test_prepare_ts_vendors.py
python3 tools/migration/prepare_ts_vendors.py --check
cd nsh && nsh check
cd nsh && nsh test src/core/core.test.tsx
cd nsh && nsh test src/core/service.test.tsx
```

PDF fixture parity (7,359 runes, anchor `pdf-0000-56c36e93`) needs the fixture inside the granted data directory, mirroring the probe setup:

```bash
HOME=<scratch-home> MAX_PDF_FIXTURE="<scratch-home>/Library/Application Support/Max Reader/fixture.pdf" \
  nsh test src/core/core.test.tsx   # run from nsh/
```

Parent integration passed five real macOS journeys and all seven packaged JSON-mode rows. The older native-module headless stand-ins remain a later migration unit.

The real-target seed is `tools/verify/seed_ts_slice1.ts`. Run the fixture server, set an isolated `MAX_READER_DATA_DIR` and `MAX_READER_FIXTURE_URL`, then run `bun tools/verify/seed_ts_slice1.ts`. Bun is an offline development tool only and is not shipped. The seed captures the article and writes one selection and one Agent citation with the same rune range.
