# NSH migration frame

## Goal

Migrate the current Max macOS app to native NSH on branch `nsh-migration/autopilot-full`. Preserve the current product scope, domain behavior, data reliability, and visual language. Do not add product features.

The baseline commit is `2a3d31085c861cfb46695d2176994626cdccb66d`. The worktree is `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot`.

The run must not modify `main`, another existing worktree, the original corpus cache, or real user data. It must not open a pull request, push, merge, or publish an installer. Local debug packages are verification artifacts, not releases.

## Definition of done

The migration is complete only when every statement below has direct evidence at the final commit.

1. A packaged macOS app runs without Go, MyGo, React WebView, or a Node sidecar. No legacy implementation remains as a runtime fallback.
2. The selected NSH mode passes `nsh check`, `nsh build`, `nsh test`, and `nsh run`. Rust code passes `cargo check --all-targets` and `cargo test` when present.
3. The new native driver replays the same user operations as the legacy driver. Visible results and normalized SQLite facts match, with documented time and identifier normalization.
4. The 20-item corpus imports twice without duplicates. All six anomaly paths pass. Capture, reading, citations, Tag, Relation, Note, Today, Timeline, Insights, cancellation, and restart recovery pass.
5. Real Pi and fx runs select `magpie/dgx-spark/Inkling-2-Mini`. Streaming, cancellation, failure closing, runtime identity, and citations pass without a protocol mock.
6. Existing databases open through a versioned, backed-up, idempotent migration. Rollback tests use copies of real databases and read-only verification.
7. Light and dark screenshots pass at key window widths. Long titles, empty data, mixed-language text, reduced motion, and keyboard-only journeys pass in the packaged app.
8. Accessibility evidence includes roles, names, state, focus order, and a native Accessibility Tree. A screen-reader gap remains open until it is measured.
9. Performance reports use the same fixtures and production settings on both versions. Each report includes samples, spread, errors, work counts, and the measured limiter.
10. Every behavior matrix row is `PASS`, `FAIL`, or `BLOCKED` with evidence. `NOT_MEASURED` and `NOT_IMPLEMENTED` never count as passes.

Any unverified critical path means the migration is not complete.

## Scope and risk

The baseline has about 70 Go files, a React frontend, schema version 5, Pi and fx adapters, a 20-item collected corpus, and nine feature-level verification journeys. Current UI also includes Insights and a standalone Agent page. Those are in scope even where older requirements omit them.

High-risk areas are transactional domain behavior, existing-database compatibility, exact citation anchors, content extraction, task recovery, native text selection, responsive three-pane layout, and real Agent streaming.

Rigor is high because the migration replaces every runtime layer and can damage local data. Every vertical slice ends in a local commit and an executable check. Failed experiments remain in the decision log with their raw output.

## Current workflow

1. Capture an executable legacy baseline in isolated data directories.
2. Record unmeasured behavior rows instead of inferring them from old reports.
3. Compare NSH modes with version-matched APIs and same-fixture probes.
4. Migrate the riskiest vertical slice before expanding domain coverage.
5. Build semantic theme tokens, app-owned controls, and motion tokens before pages.
6. Replace the MyGo-specific verification driver with native NSH acceptance.
7. Run independent verification at the committed head and retain all gaps.

## Decision principles

Foundational Thinking puts schema, state ownership, and verification before feature code. Sequence Work into Verifiable Units requires a checked commit for each slice. Build the Lever requires rerunnable comparison and acceptance scripts instead of manual database inspection. Prove It Works requires the real packaged app, real databases, and real Agent processes.

## Operator gates

No external write is authorized. A locally built `.app` is allowed for acceptance. Data deletion is limited to scratch directories created by this run and owned by its cleanup driver. A failing or missing gate stops the corresponding migration claim, not unrelated investigation.
