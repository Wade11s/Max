# Pure TypeScript core review

Verdict: ISSUES. Reviewer `5e24d3` completed and was removed.

## Required fixes

1. `atomicWrite` and `putBlob` use rename but provide no fsync. Do not claim power-loss durability. Report the limit explicitly and expose recovery health instead of a blanket perfect-health claim.
2. A dangling `current.json` pointer with no valid generation opens an empty library. Fail closed whenever an existing pointer or generation cannot be validated. Only a genuinely new directory with no pointer and no generations may start empty.
3. Fetch timeout ends after response headers. Cover the body and cap redirects at five. Avoid an unbounded `arrayBuffer()` fallback when the content length exceeds the cap.
4. `open` and `ensureService` can race and switch data directories. Use one single-flight service initialization and reject conflicting directories.
5. Validate block ordinal uniqueness, version state, and record shapes before property access. Return `CoreError.store`, not raw `TypeError`.
6. Bound generation retention after a successful commit. Full-state rewrite cost still needs a measured scale gate.
7. `OpenReport` must distinguish clean open from recovery. It cannot always claim perfect integrity.
8. `sliceRuneArray` must reject negative starts and invalid ranges at its own boundary.
9. Tests must require an explicit isolated `MAX_READER_DATA_DIR` and must not fall back to the real home.
10. PDF parity must fail when `MAX_PDF_FIXTURE` is absent instead of silently skipping.

## Comment and type follow-up

The reviewer condemned 57 comment lines. Useful external-platform exceptions were retained separately. The main structural requests are to use discriminated domain types, remove banner narration, and avoid generic stub casts. Correctness fixes take priority, but obvious banner and type slop should be cleaned in the same lane.

## Verification facts

The reviewer confirmed 7 vendor tests, 12 core tests, and 6 service tests under compatible isolation. Parent independently passed the same checks plus five real macOS journeys and all seven packaged rows before these findings. Those passes do not close the findings above.
