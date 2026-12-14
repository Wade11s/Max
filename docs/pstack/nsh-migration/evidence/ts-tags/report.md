# Pure TypeScript Tags evidence

## Goal

Implement the Tags domain in the pure TypeScript core and extend the offline converter so the new collections load for every preserved library.

## Verified results

- Tags service tests: 8 pass. API facade test: 1 pass.
- Full core suite: 50 tests pass across eight files after the new collections were added.
- Offline converter: 8 tests pass, including tags and relations mappings, merged tags, duplicate assignments and provenance.
- All nine preserved libraries convert with the new `tags`, `tagAliases`, `tagAssignments`, `tagMerges`, and `tagAuditRows` collections, then validate and open through the real TypeScript store.
- The relations-and-tags library converts 7 tags, 1 alias, 9 assignments, 3 merges, 24 audit rows, 4 relations, 8 relation citations and 1 dismissal with no unknown tables.

## Data decisions

- `mergedInto: ""` marks an active tag. Canonical names are unique only among active tags.
- Assignable resources are derived from state because the JSON store has no resource registry.
- Every delete requires `confirmed: true`, matching the legacy app layer. Unconfirmed deletes fail with `confirmation_required`.
- Merge and undo follow the legacy statement semantics, including supersession, alias remapping, and moved/duplicate counts.
- Relations are converted and validated but held in the migration report until the Relations unit defines their state collections. No relation data is silently dropped.

## Remaining work

Tag pins, agent delete proposals, the sealed agent tag-operation batch, UI wiring, and Relations state are separate units.
