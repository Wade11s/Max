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
| Package bytes | 51,962,339 | 33,768,899 |
| Idle RSS after one second | 112,416 KiB median, range 103,968 to 118,096 | 104,176 KiB median, range 97,424 to 107,552 |
| Cold process start | 3.111 s median, range 2.782 to 4.051 | 3.248 s median, range 2.756 to 4.274 |
| Start verdict | Inconclusive under high load | Inconclusive under high load |
| UI and process source lines | 479 | 872 |
| Edit feedback | 55ms measured TSX hot update | No automatic restart observed within 120 seconds in `nsh run` |
| Runtime boundary | QuickJS plus typed nshm calls | Direct Rust calls, no JavaScript VM |
| State ownership risk | Rust owns domain state, TSX mirrors DTOs and transient view state | Rust owns domain and view state |

## Costs

TSX with Rust reduces UI code and gives fast edit feedback. It increases package size by 18,193,440 bytes and idle RSS by 8,240 KiB at the median. It also adds a typed bridge for every domain command and requires care to keep DTO mirrors from becoming a second source of truth.

Pure Rust reduces package size and memory. Direct calls keep domain state in one language and remove the bridge. Its probe needed more UI code, and its edit loop did not restart automatically in the measured `nsh run` session.

## Recommendation before independent review

Prefer pure Rust for the full migration if the first vertical slice proves native Reader text, selection, dialogs, and accessibility at the required fidelity. The deciding factors are the direct domain boundary, lower memory, and smaller package. The cost is more UI code and slower iteration. Mixed remains the fallback if pure Rust cannot reproduce the Reader interaction without compromising behavior.

This recommendation is not the final architecture verdict. The architecture arena will compare the boundary and migration plan against the same evidence.

## Limits

- No full domain migration exists yet.
- No real Pi or fx acceptance has run in these probes.
- Cold timing used fresh process launches and empty data directories, but system load was high. It is inconclusive.
- Continuous gesture scrolling was not compared on both real hosts. `scrollToIndex` works in both tested directions where implemented.
- The pure Rust edit check is an absence of observed restart, not a measured rebuild duration.
