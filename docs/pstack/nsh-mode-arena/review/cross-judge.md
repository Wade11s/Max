# Cross-judge verdict

## Recommendation

The independent judge recommends Candidate-1, TSX with Rust, conditionally by 25 points over Candidate-3, pure Rust at 24. Candidate-2, also TSX with Rust, scores 21. The margin is one point, not a lock-in. Candidate-1's Reader selection gate can flip the base to Candidate-3.

| Criterion | Candidate-1 | Candidate-2 | Candidate-3 |
|---|---|---|---|
| Domain fidelity | 4 | 3 | 4 |
| Single ownership | 4 | 4 | 5 |
| Failure safety | 4 | 3 | 4 |
| Native product fidelity | 4 | 3 | 3 |
| Verification leverage | 5 | 5 | 4 |
| Migration economy | 4 | 3 | 4 |
| Total | 25 | 21 | 24 |

## Reasoning

Candidate-1 has the strongest verification mechanics and measured UI iteration evidence. It has 6 packaged journeys, 8 macOS layout checks, 479 UI and process lines, and a 55ms hot update. Candidate-3 has the cleanest ownership boundary and lower shipped cost. Its pure Rust package and memory are smaller, but its UI evidence is thinner.

Candidate-1's selection gate must prove pointer and keyboard selection, citation paint, dialogs, focus return, and accessibility roles. If that fails, the judge recommends Candidate-3 with `ext/reader-core` unchanged.

Candidate-2 is rejected as the base. It has no Reader premise gate, and its final acceptance slice combines too many independent requirements.

## Required grafts

1. Replace unreferenced final-blob deletion with Candidate-3's rule. Sweep only `blobs/tmp` and count orphan final blobs.
2. Retry and re-extraction create a new version with `ordinal+1`. Terminal versions never mutate.
3. Add the schema CHECK invariants as explicit S1 parity tests.
4. Inventory settings keys before encoding behavior. Unknown keys round-trip untouched.
5. Extend the Reader gate to keyboard selection, dialogs, and focus return.
6. Keep the evidence matrix at `PASS`, `FAIL`, or `BLOCKED`. Never count `NOT_MEASURED` as a pass.
7. Derive accent color from generator output and rendered pixels. Hard-code neither candidate hex value.
8. Do not rank modes when spread exceeds the effect or the limiter is unknown. Replace stale metrics with the final measurements.
9. Withdraw the unsupported assertion that Rust code escapes packaged sandbox permission. Add packaged network and process probes.
10. Retry creates a new version. Terminal versions never mutate.

## Factual corrections

The candidates contain stale measurements. Use the final values instead.

- Package: 51,962,899 bytes mixed, 34,263,683 bytes pure Rust. Delta 17,699,216 bytes.
- Idle RSS: 134,480 KiB mixed, 108,992 KiB pure Rust. Delta 25,488 KiB.
- Cold start: 3.019s mixed, 2.782s pure Rust. Delta 0.237s.
- Final RSS ranges do not overlap in this fixture, unlike the earlier values.
- Cold-start direction favors pure Rust, but the load and spread prevent a production guarantee.

Candidate-1's claim that mixed memory is below the legacy 125,952 KiB sample fails on the final mixed median of 134,480 KiB. A quiet-machine full-app comparison is still required.

## Open evidence gaps

- Packaged in-app Pi and fx execution, capability grants, and fx environment propagation.
- Reader text selection as a rune range, keyboard selection, and citation paint.
- Window chrome, vibrancy, application menu, and native PDF picker.
- Quiet-machine full-app package, RSS, cold start, and performance comparison.
- Corpus-scale extraction, anomalies, 100-page PDF, live public URL, and citation offsets at scale.
- Queued-task and pending-extraction recovery, current-pointer-on-failure, and orphan final blobs.
- Today ordering, chart week grouping, tag-delete confirmation, and settings key inventory.
- FTS5 tokenizer behavior, HTTP canonicalization, and exact 0.8.1 component surfaces.
- VoiceOver, keyboard-only Reader selection, IME, reduced motion, chart keyboard, and 860/760 layouts.
- Legacy-to-NSH read-only SQLite comparison.

## Judge's final status

`ISSUES`. The decision is ready only with the conditional base and required grafts. No candidate receives full marks on domain, failure, or native fidelity because extraction and packaged execution are incomplete.
