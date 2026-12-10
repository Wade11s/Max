# Pure TypeScript tags API

Goal. The Tags domain (create, rename, assign, unassign, merge, undo merge, confirmed delete, with provenance) runs in the pure TypeScript core (`nsh/src/core/service.ts`, behind `nsh/src/api/reader-core.ts`), so the slice builds on `ts-reading-notes-api.md` and `data-contract.md` with no Rust or sidecar. Legacy behavior was read from `internal/domain/tags.go` and `internal/store/tags.go`, which stay specifications only.

## Operations

```ts
createTag({ name, origin? }): Promise<{ tag: Tag; created: boolean }>
renameTag({ tagId, name, origin? }): Promise<Tag>
assignTag({ tagId, resourceId, origin?, reason?, taskId? }): Promise<{ assignment: TagAssignment; created: boolean }>
unassignTag({ assignmentId, origin? }): Promise<void>
mergeTags({ sourceTagId, targetTagId, origin? }): Promise<{ merge: TagMerge; changed: boolean }>
undoTagMerge({ mergeId }): Promise<TagMerge>
deleteTag({ tagId, origin?, confirmed? }): Promise<void>
listTags({ includeMerged? }?): Promise<Tag[]>
getTag(tagId): Promise<Tag>
getTagByName(name): Promise<Tag | null>
listTagAssignments({ tagId?, resourceId? }?): Promise<TagAssignment[]>
listTagMerges(): Promise<TagMerge[]>
listTagAuditRows(): Promise<TagAudit[]>
```

`origin` defaults to `"human"` and must be `"human"` or `"agent"`. Every write goes through one serialized `GenerationStore.transact` inside the service queue; a throw discards the whole draft (no field change, no audit row, no new generation). Idempotent no-ops (duplicate create, same-name rename, repeat assign, repeat merge) return the existing record without a transact, so the generation does not move. Errors are `CoreError` with codes `invalid`, `conflict`, `not_found`, `store`, plus `confirmation_required` for unconfirmed deletes, matching the legacy IPC code for that case.

## Data shape

`LibraryStateV1` gains five typed collections. Ids keep the legacy prefixes with 26-char tails (`tg_`, `tm_`, `ta_`, `au_`).

| Collection | Record | Notes |
| --- | --- | --- |
| `tags` | `TagRecord` | `name` canonical; `origin`; `createdAtMs`; `mergedInto` is `""` while active, else the target tag id; `mergedAtMs` null while active. Active means `mergedInto === ""`. |
| `tagAliases` | `TagAliasRecord` | `name` unique; `tagId` current owner; `mergeId`/`originTagId` set when a merge remapped the alias to its target. |
| `tagAssignments` | `TagAssignmentRecord` | Unique per (`tagId`, `resourceId`); `origin`, `reason`, `taskId` provenance; `mergeId`/`mergeRole` (`""`, `"moved"`, `"duplicate"`) record the merge that last touched the row. |
| `tagMerges` | `TagMergeRecord` | `sourceTagId`, `targetTagId`, `sourceName`, `targetName`, `origin`, `moved`, `duplicate`, `createdAtMs`, `undoneAtMs`, `supersededAtMs`. |
| `tagAuditRows` | `TagAuditRecord` | `tagId`, `mergeId`, `action` (`create`, `rename`, `assign`, `unassign`, `merge`, `undo_merge`, `delete`), `origin`, `before`, `after`, `createdAtMs`. Rows survive tag deletion. |

Canonical names are lowercased and whitespace-collapsed, at most 64 Unicode scalar runes after normalization, and unique among active tags. The boundary types (`Tag`, `TagAssignment`, and so on) are the stored records; service methods return copies. Tag types live in `nsh/src/core/types.ts` and are re-exported from `nsh/src/api/reader-core.ts`; `nsh/src/api/types.ts` (the TSX shell boundary) is unchanged in this unit.

## Behavior

- **Create.** An existing active tag with the canonical name, or an active tag reachable through an alias of that name, returns unchanged with `created: false`. Otherwise a new tag plus a `create` audit row (`after` = name) is written.
- **Rename.** Renaming to another active tag's canonical name, or to a name owned by another tag's alias, is `conflict` and writes nothing. Renaming to the current canonical name is a no-op. A real rename writes the old name as an alias of the tag (unless that alias already exists) and a `rename` audit row with before/after names; renaming back to an own alias deletes that alias row first. Renaming a merged tag is `conflict`.
- **Assign.** Assignable resources are the ids the JSON state can name: item ids, passage and citation `resourceId`s, and note `resourceId`s. An unknown resource is `not_found`; a merged tag is `conflict`. The first assignment for a (`tagId`, `resourceId`) pair wins: repeats return it with `created: false` and keep its original provenance, writing no audit row. A new assignment writes an `assign` audit row (`after` = resource id).
- **Unassign.** Removes the assignment by id and writes an `unassign` audit row (`before` = resource id), whatever tag state it is on. Unknown id is `not_found`. Removing a moved assignment means a later undo does not resurrect it.
- **Merge.** Source into itself is `invalid`. A merged target, a source merged into a third tag, or two tags sharing a canonical name is `conflict`. The merge supersedes earlier non-undone merges referenced by the source's assignments or aliases, writes the source name as an alias of the target, remaps the source's aliases to the target (recording `originTagId` = source), marks size-intersecting assignments `duplicate` (they stay on the source), moves the rest to the target as `moved`, marks the source merged, records moved/duplicate counts and source/target names, and writes a `merge` audit row. Repeating the same merge returns the existing merge with `changed: false` and writes nothing. A merge over more than 10000 assignments on either side is `conflict`.
- **Undo merge.** Restores moved assignments to the source and clears duplicate markings, deletes the alias the merge created for the source name, restores remapped aliases to the source, unmerges the source, stamps `undoneAtMs`, and writes an `undo_merge` audit row with the merge's own origin. An already-undone or superseded merge is `conflict`; unknown id is `not_found`.
- **Delete.** `confirmed` must be `true` for any origin, else `confirmation_required` and nothing is written; this is the legacy app-layer rule (`DeleteTag(id, confirmed)`), and an agent delete with confirmation runs with audit origin `agent`. A merged tag, or a tag that is the target of a live merge, is `conflict`. A confirmed delete removes the tag, its assignments, and its aliases (content is untouched) and writes a `delete` audit row whose `before` is `"<name> assignments=<count>"`.

## Reads

All reads are bounded at 200 rows. `listTags` sorts by canonical name then id and excludes merged tags unless `includeMerged` is set. `getTagByName` resolves aliases to their active owner and returns `null` when nothing matches. `listTagAssignments` returns newest first and only assignments on active tags (duplicate rows on a merged source stay hidden, as in the legacy join); `listTagMerges` and `listTagAuditRows` return newest first.

## Validation

`validateLibraryState` requires all five collections and checks, fail-closed with `store` errors: tag id shape and uniqueness; canonical stored names (equal to their normalization); valid origins; `mergedInto`/`mergedAtMs` pairing; unique active names; merged chains that end at an active tag with no cycle and no missing hop; alias name uniqueness, no collision with an active canonical name, existing owner tag and merge; assignment id and (`tagId`, `resourceId`) uniqueness, existing tag, and resource present in the derived resource set; merge row shape, counts, and not both undone and superseded; moved assignments sitting on their merge target and duplicates on their merge source; audit action vocabulary. Audit `tagId` is only shape-checked because audit rows survive deletion. Because the collections are required arrays, generations written before this unit (including current converter output) fail closed until the converter unit regenerates them with empty tag collections; no generation is silently rewritten.

## Deviations and not implemented

- Delete proposals, tag pins, and the sealed agent tag-operation batch from the legacy domain are not in this unit; they belong to the UI/converter units that follow. Nothing here returns `not_implemented`.
- `mergedInto` uses `""` for active (mirroring the domain's empty id and the existing `currentVersionId: ""` pattern) instead of `null`.
- Assignment resources are derived from existing collections because `LibraryStateV1` has no resource registry collection; a later unit that adds one must keep this set consistent with the validator.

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
nsh test src/core/reading-notes.test.tsx
nsh test src/core/tags.test.tsx
```

Outputs are recorded in the task report. This verifies the core and API layers only, not the packaged app or a corpus run.
