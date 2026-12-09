# Domain inventory

## Authority

The SQL schema in `internal/store/schema.go` is the compatibility contract. The current schema version is 5. The pure state transitions in `internal/domain` and the fixed write plans in `internal/store` define the behavior to preserve.

The independent domain inventory ran in Rex handle `6767d0`. The parent checked the MyGo transaction implementation, guarded-write test, citation validator, and fresh-database test before accepting the report.

## Core shapes

- `ContentItem` points to the current immutable `ContentVersion`. Reading state, completion, Archive, Shortlist, triage, and plan fields remain separate.
- `TextBlock` uses half-open Unicode rune offsets. Citations, passages, and highlights bind to version, block, quote, offsets, and optional page.
- `ReadingEvent` appends the post-command snapshot in the same transaction as the current-state update.
- `RelationKey` contains directed source, target, type, source version, and target version. Never sort the endpoints.
- Tag merge rows retain moved and duplicate assignments, aliases, audit history, undo state, and supersession state.
- Note revisions increment monotonically and reject stale expected revisions with the current content.
- Agent tasks use explicit states and an idempotency key. Result artifacts and terminal state share one transaction.

## Transaction and query constraints

`Store.Write` holds one mutex across planning and the fixed statement batch. Reads use the same mutex. Every read is bounded to at most 201 rows, and list pages use keyset cursors. The new store must preserve these constraints without depending on UI serialization.

The new implementation must check guarded row counts before committing. The MyGo implementation checks them after `Transaction` returns, which means a mismatch is reported after the batch is durable. `internal/store/guard_test.go` checks only the error. This is a baseline reliability defect, not behavior to reproduce.

Citation validation must also compare quote text with the normalized blob at the stored rune range. The current store checks ownership, range, and page, while the Agent parser locates the quote earlier. Moving this check to the storage boundary closes the direct-write gap without changing valid user behavior.

## Risk order

1. Version finalization, normalized blocks, rune offsets, and citation resolution.
2. Agent result commit, idempotency, cancellation, and restart reconciliation.
3. Tag merge, undo, and audit.
4. Note revisions and links.
5. Today, Library, Timeline, and Insights projections.

## First vertical slice

Implement capture, version finalization, Reader blocks, one saved selection, and one Agent citation resolving to the same normalized range. Use one real article and one real PDF. Assert the normalized hash, block kinds, rune ranges, exact block text, selection round trip, and citation text.

This slice proves the shared foundation before the remaining views and Agent workflows depend on it.

## Baseline test gaps

- No test opens a real version 4 database and migrates it to version 5.
- No test proves that a guarded-write mismatch rolls back sibling statements.
- No store test proves that citation text matches the normalized blob.
- No write test proves every block range fits the normalized text.
- No concurrent-process test covers the single-writer assumption.
- No test covers version-less human Relations, more than 200 Tags, or relation-prompt Tag overflow.

These rows stay open until the new suite measures them. Their presence in old code is not evidence of correct behavior.
