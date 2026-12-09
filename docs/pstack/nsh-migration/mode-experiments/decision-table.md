# NSH mode decision table

## Candidates

Pure TSX was excluded before a full prototype. NSH 0.8.1 has no SQLite or PDF extraction module, and an external storage or parser sidecar would violate the runtime constraint. TSX remains eligible for the mixed UI layer.

Both remaining probes use the same corpus `reader.db`, HTML, two-page PDF, 1,000 row records, and deterministic subprocess fixture. Raw artifacts are in `raw/`. Throwaway source is in `.scratch/nsh-migration/mode-probes`.

| Criterion | TSX with Rust | Pure Rust |
|---|---|---|
| Storage | Schema 5, foreign keys, commit, forced rollback, reopen, and bounded reads pass | Same checks pass |
| HTML | `readability-rs` plus `TextView.plain_text` returns all three paragraphs and hash `88d8ceb553830d06` | Same text and hash |
| PDF | Both pages return with exact page text | Same page text |
| Layout and list | 14 headless checks and 8 macOS checks pass | 20 headless checks and 3 macOS checks pass |
| Subprocess | Streaming, stdin, exit 7, and SIGTERM cancellation pass | Streaming, stdin, exit 7, and cancellation pass |
| Package journeys | Six packaged journeys pass with screenshots and native AX evidence | Four packaged journeys pass with native AX evidence and a window screenshot |
| Package bytes | 51,962,899 | 34,263,683 |
| Idle RSS after one second | 134,480 KiB median, range 113,824 to 138,240 | 108,992 KiB median, range 105,168 to 109,232 |
| Cold process start | 3.019 s median, range 2.627 to 3.068 | 2.782 s median, range 2.685 to 2.801 |
| Start verdict | INCONCLUSIVE: mixed spread 0.441s exceeds the 0.237s gap and direction flips across runs | INCONCLUSIVE: cold ranges overlap and load varies |
| UI and process source lines | 479 | 872 |
| Edit feedback | 55ms measured TSX hot update | No automatic restart observed within 120 seconds in `nsh run` |
| Runtime boundary | QuickJS plus typed nshm calls | Direct Rust calls, no JavaScript VM |
| State ownership risk | Rust owns domain state, TSX mirrors DTOs and transient view state | Rust owns domain and view state |

## Post-arena Reader selection interrogation

The independent architecture judge returned `ISSUES`, ranking candidate 1 mixed at 25, candidate 3 pure Rust at 24, and candidate 2 at 21. Its required grafts are in `../nsh-mode-arena/review/cross-judge.md`; this is not an unconditional architecture approval.

The follow-up selection probes produced these executable results:

- Mixed passes exact pointer selection and citation-range recovery on headless and the real macOS target. The pointer selects `citation target` at UTF-16 `36..51`, recovered as runes `35..50`. Cmd+A selects the full emoji/CJK paragraph at UTF-16 `0..58`, recovered as runes `0..57`. The parent independently reran both suites; logs are `.scratch/nsh-migration/interrogate/mixed/raw/{parent-headless.txt,parent-macos-target.txt}`.
- Pure Rust passes real macOS pointer reading, keyboard extension, select-all, and UTF-16/rune recovery. Its report is `.scratch/nsh-migration/interrogate/rust/REPORT.md`.
- Pure Rust citation activation remains **ISSUES**. `ElementRef::set_selection(102, 124)` routes to input-only selection handling; the selectable view clears instead of selecting the cited phrase. The real-target log records `citation_native_selected:false` and `selection_cleared_by_citation:true` in `.scratch/nsh-migration/interrogate/rust/raw/nsh-test-macos-citation.log`. Mixed proved citation-range recovery, not native arbitrary-range selection, so this limitation must not be treated as a pure-Rust-only defect without a mixed runtime attempt.
- Both original disk-exhaustion attempts and subsequent probe failures are preserved. No failed calibration or headless-only result is counted as real-macOS proof.

Reader selection reading no longer blocks either candidate. Citation activation, packaged in-app Pi/fx execution, and full Reader fidelity remain open implementation gates. **The operator has now selected TSX with Rust for production.** This is a product implementation decision, not a claim that those gates have passed.

## Production direction

Use the mixed architecture from candidate 1 with the judge's required grafts. Rust owns durable domain state, storage, extraction and Agent transports. TSX owns only window-local presentation state. The first production slice is capture, immutable version finalization, Reader blocks, one saved selection, and one citation resolving to the same normalized rune range.

Citation activation uses a `TextViewDocument` highlight and `ViewRef.reveal`, not `InputRef.set_selection`, which NSH 0.8.1 reserves for inputs. This must be verified on the packaged app; it is not proven by the probe's range arithmetic alone.

## Costs

TSX with Rust reduces UI code and gives fast edit feedback. It increases package size by 17,699,216 bytes and idle RSS by 25,488 KiB at the median. It also adds a typed bridge for every domain command and requires care to keep DTO mirrors from becoming a second source of truth.

Pure Rust reduces package size and memory. Direct calls keep domain state in one language and remove the bridge. Its probe needed more UI code, and its edit loop did not restart automatically in the measured `nsh run` session.

## Recommendation before independent review

Prefer pure Rust for the full migration if the first vertical slice proves native Reader text, selection, dialogs, and accessibility at the required fidelity. The deciding factors are the direct domain boundary, lower memory, and smaller package. The cost is more UI code and slower iteration. Mixed remains the fallback if pure Rust cannot reproduce the Reader interaction without compromising behavior.

This recommendation is not the final architecture verdict. The architecture arena will compare the boundary and migration plan against the same evidence.

## Limits

- No full domain migration exists yet.
- Real Pi and fx protocol logic passed 12 runs plus four parent reruns. NSH in-app execution remains unverified.
- Earlier cold timing used fresh process launches and empty data directories under high load. The final run has a 0.237s median gap, which is small measured overhead rather than a production guarantee.
- Continuous gesture scrolling was not compared on both real hosts. `scrollToIndex` works in both tested directions where implemented.
- The pure Rust edit check is an absence of observed restart, not a measured rebuild duration.
