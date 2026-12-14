# Pure TypeScript relations API

Goal. The Relations domain (directed version-pair suggestions with evidence citations, pin, dismiss, and dismissal history) runs in the pure TypeScript core (`nsh/src/core/service.ts`, behind `nsh/src/api/reader-core.ts`), so the slice builds on `ts-tags-api.md` and `data-contract.md` with no Rust or sidecar. Legacy behavior was read from `internal/domain/relations.go` and `internal/store/relations.go`, which stay specifications only.

## Operations

```ts
suggestRelation({ fromResourceId, toResourceId, relationType, fromVersionId?, toVersionId?, rationale, evidence?, citations?, origin?, taskId? }): Promise<{ relation: Relation; created: boolean }>
pinRelation({ relationId }): Promise<Relation>
dismissRelation({ relationId }): Promise<RelationDismissal>
getRelation(relationId): Promise<Relation>
listRelations({ resourceId }): Promise<Relation[]>
listRelationCitations({ relationId }): Promise<RelationCitation[]>
listRelationDismissals({ resourceId }): Promise<RelationDismissal[]>
```

`origin` defaults to `"human"` and must be `"human"` or `"agent"`. Every write goes through one serialized `GenerationStore.transact` inside the service queue; a throw discards the whole draft (no relation, citations, or dismissal, and no new generation). Idempotent no-ops (repeat suggest, repeat pin, repeat dismiss) return the existing record without a transact, so the generation does not move. Errors are `CoreError` with codes `invalid`, `conflict`, `not_found`, and `store`.

## Data shape

`LibraryStateV1` gains three typed collections. Relation ids keep the legacy prefix with a 26-char tail (`rl_`).

| Collection | Record | Notes |
| --- | --- | --- |
| `relations` | `RelationRecord` | `fromResourceId`, `toResourceId`, `relationType`, `fromVersionId`, `toVersionId`, `rationale`, `evidence`, `origin`, `status`, `taskId`, `createdAtMs`, `updatedAtMs`. Version ids are `""` when that side is not version-scoped. |
| `relationCitations` | `RelationCitationRecord` | `relationId`, `side` (`"from"` or `"to"`), `ordinal` per side, `versionId`, `blockId`, `quote`, half-open rune range (`startRune`, `endRune`), `page` (null or the block page). |
| `relationDismissals` | `RelationDismissalRecord` | The full directed key plus `dismissedAtMs`. The key is the dismissal primary key, as in the legacy table. |

A relation key is `(fromResourceId, toResourceId, relationType, fromVersionId, toVersionId)`. It is ordered and never sorted or collapsed: the reverse direction, another type, or another version on either side is a different key. Relation types are `related`, `extends`, and `contradicts`; statuses are `suggested`, `pinned`, and `dismissed`. The boundary types are the stored records; service methods return copies. Relation types live in `nsh/src/core/types.ts` and are re-exported from `nsh/src/api/reader-core.ts`; `nsh/src/api/types.ts` (the TSX shell boundary) is unchanged in this unit. Field names match the rows the offline converter already emits (`tools/migration/legacy_sqlite_to_json.py`, unchanged here), so the converter unit can place them in state without renaming.

## Behavior

- **Suggest.** Endpoints must be distinct existing content items; an unknown item is `not_found` and a self-relation is `invalid`. A present version id must exist (`not_found`) and belong to its endpoint item (`invalid`). The type must be valid and the rationale non-empty. Evidence takes one of two legacy shapes, unified in one operation: structured `citations` (1 to 2 per side, at least one per side, ordinals assigned per side in input order) or a free-text `evidence` string (the legacy `SuggestRelation` path, no citation rows). When citations are supplied without `evidence`, the stored evidence text is derived from the first quote on each side, matching the legacy proposal text. When citations are supplied, each must reference a succeeded version belonging to its side's endpoint, a block belonging to that version, a range inside the block, a page equal to the block page (filled from the block when omitted), a quote whose rune count equals the range length, and a quote equal to the normalized blob slice at that range; any mismatch fails closed and writes nothing. A new relation starts `suggested`.
- **Suggest repeat.** Repeating the exact directed key with a live (suggested or pinned) relation returns the existing relation with `created: false` and writes nothing; the first suggestion's rationale, evidence, and citations win. If the key has a dismissal row, or the existing relation is dismissed, suggesting that exact key fails with `conflict` and writes nothing. This is the brief's rule and differs from legacy `SuggestRelation`, which returned the dismissed row: dismissal now blocks re-suggestion of the same version pair, while a new version on either side is a new key and can be suggested again. The reverse direction is a different key and is unaffected by a dismissal.
- **Pin.** Moves `suggested` to `pinned` and stamps `updatedAtMs`. Pinning an already pinned relation returns it unchanged without a transact. Pinning a dismissed relation is `conflict`. Unknown id is `not_found`; a malformed id is `invalid`.
- **Dismiss.** Records a dismissal row with the relation's full directed key and the dismissal time, and marks the relation `dismissed` with the same timestamp, in one transact. Repeating dismiss returns the stored dismissal row unchanged (original key and original time) without a transact and without duplicating the row. A pre-existing dismissal row for the key is reused rather than duplicated.

## Reads

All reads are bounded at 200 rows, like the other service lists. `listRelations({ resourceId })` includes both directions (the resource as `from` or as `to`), newest `updatedAtMs` first with relation id descending as the tiebreak, and includes dismissed relations as the legacy list does. `listRelationCitations({ relationId })` returns citations ordered by side (`from` before `to`), then ordinal, and returns an empty list for an unknown relation. `listRelationDismissals({ resourceId })` includes dismissals in both directions, newest `dismissedAtMs` first with the full key descending as the tiebreak.

## Validation

`validateLibraryState` requires all three collections and checks, fail-closed with `store` errors: relation id shape and uniqueness; distinct endpoints that reference existing items; known relation types, statuses, and origins; non-empty rationale and evidence; integer timestamps; declared version ids that exist and belong to their endpoint item; duplicate directed keys; citation references to an existing relation; side vocabulary; ordinal uniqueness and the two-per-side cap; citation versions belonging to the side's endpoint item; citation blocks belonging to the citation version and endpoint; ranges inside the block; page equal to the block page; quote rune count equal to the half-open range length; and dismissal rows with distinct known endpoints, valid types, endpoint-owned versions, integer times, and no duplicate keys. The validator has no blob access, so the exact normalized-blob slice check lives in the service at write time; the validator enforces the range, page, block, and quote-length facts it can prove from state alone. Because the collections are required arrays, generations written before this unit fail closed until the converter unit regenerates them with the converted relation rows. Converted legacy relations may carry zero citations (the free-text path), so the validator accepts 0 to 2 citations per side and validates every row present rather than requiring citations.

## Deviations and not implemented

- Candidate selection, relation proposals, and task completion (`CompleteRelationTask`, relation counts) from the legacy domain are not in this unit; they belong to the agent/UI units that follow. Nothing here returns `not_implemented`.
- Legacy cursor pagination for relations and dismissals is not ported; reads follow the existing bounded-slice pattern used by the tags lists.
- Repeat dismiss returns the stored dismissal time. Legacy `Dismiss` rebuilt the dismissal with the caller's time on repeat; the stored time is the one the history list must preserve.

## Verification

Each file ran on its own under a scratch `HOME` nested in the granted data directory, with the measured PDF fixture (8258 bytes) copied into the data directory:

```bash
HOME=<scratch-home> \
MAX_READER_DATA_DIR="<scratch-home>/Library/Application Support/Max Reader" \
MAX_PDF_FIXTURE="<scratch-home>/Library/Application Support/Max Reader/fixture.pdf" \
nsh check
nsh test src/core/core.test.tsx
nsh test src/core/corrections.test.tsx
nsh test src/core/service.test.tsx
nsh test src/core/api-singleflight.test.tsx
nsh test src/core/api-reading-notes.test.tsx
nsh test src/core/api-tags.test.tsx
nsh test src/core/api-relations.test.tsx
nsh test src/core/reading-notes.test.tsx
nsh test src/core/tags.test.tsx
nsh test src/core/relations.test.tsx
```

Outputs are recorded in the task report (58 core tests pass across the ten files). This verifies the core and API layers only, not the packaged app or a corpus run.
