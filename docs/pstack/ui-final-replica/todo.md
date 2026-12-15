# pstack todo: Replicate the final Doop UI in Max Reader
<!-- pstack:todo v1 -->
- [x] 01 Trace the NSH shell, views, UI layer, theme tokens and verification drivers (done 2026-12-14T19:06:21Z: Traced shell, views, UI layer, theme tokens, queries and verification drivers)
- [x] 02 Architect the final UI data shape and module boundaries (done 2026-12-14T19:06:21Z: Chose in-place shell redesign with local InspectorTab state and two read-only query extensions)
- [x] 03 Throughput checkpoint - blocking first steps (done 2026-12-14T19:06:21Z: Tokens, data shape and query tests must land before screen work)
- [x] 04 Throughput checkpoint - independent workstreams (done 2026-12-14T19:06:21Z: Single code-coupled owner; UI components and views share Shell state, so parent fan-out would add merge risk)
- [x] 05 Throughput checkpoint - shared mutable state (done 2026-12-14T19:06:21Z: Shell owns navigation and query signals; DetailPane owns only its tab signal; no concurrent writers)
- [x] 06 Throughput checkpoint - smallest safe decomposition (done 2026-12-14T19:06:21Z: One Kimi owner is the smallest safe decomposition for this coupled NSH refactor)
- [x] 07 Delegate implementation to magpie/kimi-code-cn/k3.1-pro:max in the new worktree (done 2026-12-15T03:52:40Z: Kimi implemented and committed seven units on ui/final-replica)
- [x] 08 Verify the native reader against the final Doop design (done 2026-12-15T03:52:40Z: Parent reran final_ui_replica.sh 10/10 PASS, full headless 25/25, and inspected native screenshots)
- [x] 09 Review the diff and fix proven defects (done 2026-12-15T03:52:40Z: OCR range review covered 44 files; Comment Sicko findings fixed; WeekStrip semantics and Tags nav selection corrected)
- [x] 10 Commit small verified units and report evidence (done 2026-12-15T03:52:40Z: Nine commits on ui/final-replica, clean worktree, no push)
