# Architecture Arena synthesis

## Outcome

Candidate 3 is the base for `architecture.md`.

The first judge, using zhipu, returned a provider quota error and produced no review. The replacement judge used Grok. Its real provider differs from the parent's `kimi-code-cn` provider. The judge read all three candidates and the disputed spike evidence. It did not run code.

| Criterion | Candidate 1 | Candidate 2 | Candidate 3 |
| --- | --- | --- | --- |
| Domain invariants and coverage | 4 | 3 | 4 |
| State ownership and boundaries | 4 | 3 | 4 |
| Transactions and recovery | 5 | 3 | 4 |
| Agent normalization and safety | 4 | 3 | 5 |
| Real-app verification | 4 | 4 | 5 |
| Simplicity and maintenance | 3 | 3 | 4 |
| Total | 24 | 19 | 26 |

The parent independently read every candidate end to end and agrees with the judge's base selection. Candidate 3 has the smallest coherent Agent and output-validation model. Its local defects are correctable without changing the process or storage shape.

## Grafts

From candidate 1:

- The store mutex spans pre-read planning and the fixed SQLite commit.
- Relation uniqueness is directed. Tag merge undo uses `moved` and `duplicate` row markers rather than replaying a large assignment snapshot.

From candidate 2:

- Saved Passage is a Resource kind.
- Agent-originated Tag deletion can proceed only after explicit user confirmation.

## Important corrections

The synthesis resolves these candidate disagreements:

- `extends` and `contradicts` use directed pairs.
- Removing a Today row does not clear Shortlist.
- Continue Reading includes opened items with no progress.
- Inbox uses an explicit triage timestamp.
- Each regeneration creates a new Summary Resource.
- ReadingRecommendation is separate from Relation.
- Reopen is explicit. Ordinary Open does not unfinish an item.
- Progress alone never completes reading.
- Agent output uses `zh-Hans` by default.
- Third-party embeds are cut from the initial Reader.
- No initial Agent capability requires an approval dialog. Unexpected capability requests fail closed.
- Suggested Relations with evidence remain visible and labeled. Pin changes priority, not initial visibility.
- Reading columns are authoritative state. Reading events are audit history, not a second projection owner.
- React polls persisted DTOs. The design does not assume unproven push events.

## Rejected approaches

All candidates agreed on these exclusions:

- A server or Node sidecar.
- A second SQLite engine in the initial app.
- A separate vector database.
- Event sourcing, CQRS, or frontend-owned domain state.
- Codex or ACP v2 as an automatic fallback.
- Vector-only Relations.
- Silent Agent fallback or output repair.

The synthesis also rejects candidate 1's fx notice registry and candidate 2's frontend-generated database idempotency keys. The structured output envelope handles fx notices without versioned substring rules. Go owns mutation identity.

## Verification state

This is a design synthesis. No production implementation has been built from it yet.

The spike evidence covers the individual shell, SQLite, extraction, Pi RPC, and fx ACP paths. Both target-model spikes proved Pi and fx with `magpie/dgx-spark/Inkling-2-Mini`, including structured output and exact citations. The store checks must still be repeated on the pinned MyGo version. The multi-phase plan must include PDF transfer size, packaged app assets, and corpus-scale checks.
