# Technical spike results

## Purpose

This report records behavior observed in throwaway prototypes. Production code must implement the selected boundaries and verify them again at repository and app scale.

## Desktop shell

Use the stable MyGo Webview scaffold for the first production shell. The spike used MyGo `v0.11.1` on macOS with Go 1.27.4 and Bun 1.4.5.

A real page window called a bound Go method and rendered the returned text. MyGo automation observed one `page` window, returned `unsupported` for `tree`, drove the button through `eval`, waited for `idle`, and captured a valid PNG. The parent rebuilt and repeated the run. The app exited and removed its socket.

Evidence: `.scratch/stack-spikes/mygo-shell/RESULTS.md` and `shot-parent.png`.

## SQLite

Both candidates passed nine behavior checks in separate processes:

- `modernc.org/sqlite` through `database/sql`.
- `github.com/egoist/mygo/plugins/sqlite` through the MyGo Go API.

FTS5 table creation, insertion, `MATCH`, `bm25` ordering, and `snippet` all passed. Transaction commit and rollback passed. Foreign keys remained enabled after reopen in the configured paths.

MyGo enables foreign keys by default and rejects multiple statements in one `Execute`. It supports fixed-statement transactions only, buffers query results, and rejects `time.Time` bindings. Modernc supports interactive transactions and `time.Time`, but requires explicit foreign-key configuration and permits multiple statements.

The spike recommends MyGo SQLite behind one Go store package. The architecture Arena must accept or reject that recommendation after checking domain transaction needs. Production reads must use pagination. Timestamps must use an explicitly supported encoding.

Evidence: `.scratch/stack-spikes/sqlite/NOTES.md`. The parent rerun produced nine passes for each driver.

## HTML and PDF extraction

Use `codeberg.org/readeck/go-readability/v2` for HTML readability.

Use `github.com/klippa-app/go-pdfium` with its WebAssembly backend for PDF text extraction. This path runs PDFium through `wazero` with `CGO_ENABLED=0`.

The selected HTML path extracted the expected title and two source phrases. PDFium passed all phrase checks on the 19-page RAG paper and the 100-page GPT-4 Technical Report. The parent rerun passed all three cases.

`ledongthuc/pdf` was rejected. It lost word boundaries in both papers, and its row API did not repair them.

PDFium emits control characters that require boundary sanitization. Scanned PDFs, encrypted PDFs, complex layouts, and non-Latin extraction remain unverified. The HTML test used a normalized article body, so boilerplate removal needs more corpus coverage.

Evidence: `.scratch/stack-spikes/extraction/README.md` and `out/verify-run2.txt`.

## Local Pi RPC

Use a Go-owned `pi --mode rpc --no-session` subprocess for the first local Agent adapter.

The spike disabled tools, extensions, MCP, skills, prompt templates, project context, approval, and thinking for the reading prompt. It observed streamed deltas, an authoritative final message, and `agent_settled`. The Chinese summary contained the exact English source quotation. Abort produced an aborted final message and `agent_settled`. Standard-input EOF shut Pi down without leftover processes.

Production adapters must treat `agent_settled` as the idle signal. A prompt response or an abort response does not mean completion. Startup needs a first-response deadline because Pi has no ready event.

Evidence: `.scratch/stack-spikes/pi-rpc/NOTES.md`. The parent rerun passed with no tool events.

## fx through ACP v1

Use `github.com/coder/acp-go-sdk` for the first ACP v1 client. No official Go SDK was found in the ACP project's primary documentation.

The real fx subprocess negotiated protocol version 1, created a session, streamed message updates, returned the required token, and exited cleanly. Cancellation returned `stopReason=cancelled`. The parent repeated both paths and found no remaining fx process.

fx emits environment bootstrap notices as ordinary `agent_message_chunk` updates. The production adapter must classify or filter these messages before they reach Summary or Chat content. Filesystem, terminal, and elicitation capabilities were not advertised in the spike.

Authentication, session restore, and cancellation during tool execution remain unverified.

Evidence: `.scratch/stack-spikes/acp/NOTES.md` and the sanitized evidence files.

## Target-model acceptance

Both adapters were rerun with provider `magpie` and exact model `dgx-spark/Inkling-2-Mini`.

Pi passed two fresh runs. `get_state` and the assistant message both reported the exact provider and model. The target model produced valid `<final_json>` with a Chinese summary and an exact English source quotation. The parent rerun printed `VERIFY BOTH PASS` with no tools or fallback.

fx passed two fresh runs with 20 checks each. ACP session options and `session/set_config_option` responses confirmed the exact provider and model. Bootstrap text remained outside the parsed envelope. The parent rerun passed and left no fx process.

The tested fx build fails `session/new` when provider selection uses `fx acp --provider magpie`. Use `FX_PROVIDER=magpie` and `FX_MODEL=dgx-spark/Inkling-2-Mini`, then verify the ACP session values. Do not fall back to another provider or model.

Target-model evidence:

- `.scratch/stack-spikes/pi-rpc/model-check/evidence/`
- `.scratch/stack-spikes/acp/model-check/NOTES.md`

## Remaining implementation checks

The production phases still need to prove:

- Parser behavior across the independently collected corpus.
- SQLite behavior under real domain transactions and restart recovery.
- MyGo packaging with the SQLite native library and PDFium WebAssembly asset.
- Project verification skill launch, isolation, evidence, and cleanup.
- Pi and fx behavior on real article prompts and controlled app tools.
- Cross-provider review of the final architecture and code.
