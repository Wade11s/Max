# Production NSH migration plan

## Goal and operator choice

Migrate Max to a native NSH app on `nsh-migration/autopilot-full`. The latest operator requirement on 2026-12-10 is NSH TSX only, with no Rust or mixed mode for new production work. A real macOS probe found `WASM_TYPE=undefined` and no SQLite module, so pure TSX cannot currently satisfy the schema-5 SQLite and PDF requirements. The pure TSX gate is **BLOCKED** pending an operator decision between native storage and a changed data/PDF contract. See `ts-only-gate.md`.

The mixed sections below describe the last verified comparison implementation. They are not authorization for new mixed production work, and they do not justify deleting anything. No pull request, push, merge, installer publication, real-user-data write, or legacy deletion is authorized. Local commits and local debug `.app` builds are allowed. Every runtime check uses a fresh `MAX_READER_DATA_DIR` under `.scratch/nsh-migration/runs`.

## Data shape

The first slice uses these domain records:

```text
ContentItem(id, canonicalUrl, title, createdAt)
ContentVersion(id, itemId, ordinal, sourceKind, originalBlob, normalizedBlob, state)
TextBlock(id, versionId, ordinal, kind, text, startRune, endRune, page?)
CitationAnchor(versionId, blockId, startRune, endRune, quote)
Passage(id, versionId, blockId, startRune, endRune, quote, createdAt)
```

Ranges are half-open Unicode scalar-value offsets. A citation is valid only against its immutable version. The quote must equal the normalized blob slice at the stored range. Block spans must cover the normalized text without overlap. Retrying or re-extracting creates `ordinal+1`; terminal versions never mutate.

Rust owns every durable value and all projection results. TSX owns route, selected item, pane presentation, drafts, focus, scroll offsets, hover and one-shot toasts. TSX never writes back a cached domain record. Commands return a revision and typed invalidations; views reread bounded snapshots.

The app reads `process.env.MAX_READER_DATA_DIR ?? process.dataDir` and fails visibly when neither exists. NSH 0.8.1 resolves `${homeDir}` in `nsh.json` and the capability roots through `HOME`. Every verification launch therefore sets `HOME` to a fresh scratch home and `MAX_READER_DATA_DIR` to `$HOME/Library/Application Support/Max Reader`. The real home and real database are never valid test targets.

## Production layout

- `nsh/nsh.json`: mixed manifest, capabilities and the legacy-compatible data location.
- `nsh/App.tsx`: mounts the native shell.
- `nsh/src/`: TSX shell, views, controls and typed bridge client.
- `nsh/ext/reader-core/`: native module, domain, store, blobs, ingest and projections.
- `nsh/*.test.tsx` and `nsh/.macos/`: headless and real-macOS journeys.
- `tools/verify/boundary_check.sh`: rejects framework imports outside the native-module boundary.
- `tools/verify/nsh_slice1.py`: isolated packaged-app evidence, normalized SQLite facts, screenshots and cleanup.
- `docs/pstack/nsh-migration/evidence/slice1/`: license-safe evidence and reports.

Only `bridge` and the crate root may import `nsh_core`. Domain, store, ingest and projections remain ordinary Rust and testable without an engine. All external data is parsed into branded identifiers and typed commands at the boundary. The app lives under `nsh/` so NSH test discovery never collects the legacy React suite.

## Slice 1 behavior

1. Open schema 5 at an isolated legacy-compatible path, with foreign keys enabled and integrity checks.
2. Capture one real article and one real PDF from the preserved fixture inputs. A repeated canonical capture creates no second item.
3. Finalize immutable versions and normalized blocks with legacy-equal text and spans.
4. Show a native three-pane shell and paged Reader blocks.
5. Save one pointer selection and recover its rune range, including emoji and CJK cases.
6. Save one citation and activate it. The Reader reveals its block and paints exactly the stored range using a `TextViewDocument` highlight. Do not use the input-only `set_selection` command.
7. Force a quote/range mismatch and roll back every sibling write.
8. Close and reopen the app. The same item, version, passage and citation render from SQLite.

## Slice 1 acceptance gates

- `nsh check`, `nsh build`, `nsh test`, `cargo check --all-targets`, and `cargo test` pass.
- The real macOS target proves pointer selection, keyboard selection, dialog focus return, accessibility roles and citation paint. Screenshots and the native Accessibility Tree are evidence.
- The packaged app runs with an isolated data directory and no Go, MyGo, React WebView or Node sidecar.
- Schema 5 and blob layout remain compatible. Preserved database copies open read-only with clean integrity and foreign-key checks.
- HTML produces 1,411 normalized characters and the accepted PDF fixture produces 7,359 after newline normalization on the same fixtures. Block spans and anchors match the legacy path.
- Duplicate canonical capture is idempotent. A retry creates a new immutable version.
- Citation mismatch and guarded-write mismatch each roll back the full transaction.
- Migration v1-v4, v6 refusal, forced migration failure and second-open idempotency are tested before the compatibility claim closes.
- The evidence matrix records `PASS`, `FAIL`, or `BLOCKED` for every row. Unmeasured rows never count as passes.

## Slice 2 evidence

Reading commands, `reading_events`, Today, Timeline and Insights are implemented in Rust and exposed through the native bridge. The final verification run passed 63/63 headless checks, 17 direct Rust tests per crate target, and 11/11 real-macOS journeys. A local 55.41 MiB ad-hoc `.app` builds and passes strict codesign verification. Progress-slider input is still BLOCKED, and the packaged regression launch was rejected by desktop interaction policy; neither is a behavioral pass. See `evidence/slice2/report.md` for commands, logs, fixed defects and remaining gates.

## Slice 3A evidence

Native Notes now create and edit through guarded revision transactions, retain `note_revisions`, and link to stored passages by coordinates without accepting quote text from TSX. The inline Details editor passed the full 70-check headless suite and a real macOS create/link/edit/fresh-app-reload journey; the complete real suite is 12/12. See `slice3-notes-api.md` and `evidence/slice3-notes/report.md`. Tags, Relations, deletion and packaged Notes behavior remain open.

## Later units

S2 covers reading state, Today, Timeline, Insights and responsive layout. S3 covers notes, selections, tags and saved views. S4 adds the native PDF picker and large-PDF fixture. S5-S7 add real packaged Pi/fx Summary, Chat, Relations and recovery. S8 finishes all routes, themes, keyboard and reduced-motion journeys. Legacy deletion is one wave only after the complete frame passes.

The existing `verify-reader` skill drives the MyGo socket and cannot verify this NSH app. Until a native `verify-*` replacement lands, the manual check is the real packaged app driven by `nsh test --target macos`, native Accessibility Tree capture and read-only SQLite comparison.
