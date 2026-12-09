# NSH architecture arena contract

## Artifact

Each candidate writes one `architecture.md` for the complete Max migration. It must choose TSX with Rust or pure Rust and define the data shapes, module boundaries, state owners, migration order, verification seams, and legacy removal conditions.

Use the shared evidence, not framework preference. The selected shape must preserve the current macOS product and eliminate Go, MyGo, React WebView, and Node sidecar fallbacks.

## Shared inputs

- `docs/pstack/nsh-migration/frame.md`
- `docs/pstack/nsh-migration/data-contract.md`
- `docs/pstack/nsh-migration/baseline/matrix.md`
- `docs/pstack/nsh-migration/inventory/domain.md`
- `docs/pstack/nsh-migration/inventory/ui.md`
- `docs/pstack/nsh-migration/inventory/nsh-capabilities.md`
- `docs/pstack/nsh-migration/mode-experiments/decision-table.md`
- `docs/pstack/nsh-migration/mode-experiments/live-protocol/report.md` when present

## Required decisions

1. Name the selected NSH mode and its cost.
2. Define the domain records and state machines needed to preserve the baseline. Use typed identifiers and explicit owners.
3. Show how the same schema and blob layout open with backup, rollback, idempotency, and bounded queries.
4. Place guarded-write checks and citation quote verification inside the storage transaction.
5. Describe capture, reading, selections, notes, Tags, Relations, Today, Timeline, Insights, Agent tasks, and restart recovery.
6. Define semantic theme tokens, app-owned controls, motion tokens, responsive panes, and native accessibility.
7. Define native verification through `nsh test`, packaged app Accessibility Tree evidence, and read-only SQLite comparisons.
8. Order thin vertical slices and name the exact gate before deleting each legacy subsystem.

## Rubric

Score each criterion from 0 to 5 with evidence from the candidate.

1. **Domain fidelity.** The shape preserves schema, invariants, citations, direction, revisions, and idempotency.
2. **Single ownership.** Every piece of state has one owner. Framework boundaries cannot duplicate business truth.
3. **Failure safety.** Cancellation, restart, migration rollback, permissions, and atomic writes are designed and testable.
4. **Native product fidelity.** The plan covers the current UI, accessibility, motion, responsive layout, and text extraction.
5. **Verification leverage.** Each slice has an executable check on the real app, real database, and real Agent processes.
6. **Migration economy.** The plan is small, sequenced by risk, and deletes legacy code only after replacement paths pass.

## Candidates

- `candidate-1`: mistral-vibe/deepseek-v4-1-flash-1017 at max.
- `candidate-2`: workbuddy/hy4flash-free at high.
- `candidate-3`: openrouter/meta/muse-ember-1.1:free at max.

Each candidate writes only in its own directory. Candidates may reject the parent's pure-Rust leaning when the evidence favors mixed.

## Cross-judge

Use the first different-real-provider entry in the cross-judge pool, openrouter/meta/muse-ember-1.1:free at max, with read-only tools. Score every candidate by path label against all six criteria and recommend a base.
