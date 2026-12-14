# Pure TypeScript Relations evidence

## Goal

Implement directed version-pair relations with evidence citations, pin, dismiss, and dismissal history in the pure TypeScript core, and convert every preserved relation into the JSON store.

## Verified results

- Relations service tests: 7 pass. API facade test: 1 pass.
- Full core suite: 58 tests pass across ten files.
- Offline converter tests: 8 pass. All nine preserved libraries now carry `relations`, `relationCitations`, and `relationDismissals` in their state and still validate and open.
- The relations-and-tags library converts 4 relations, 8 two-sided citations, and 1 dismissal, including the same content pair under different versions and types.

## Data decisions

- The key is the ordered tuple `(fromResourceId, toResourceId, relationType, fromVersionId, toVersionId)`. It is never sorted or collapsed.
- Repeating a live exact key is a no-op. Suggesting a dismissed exact key fails with `conflict`. This is stricter than the legacy suggestion path and is recorded in the API doc.
- Evidence supports structured citations on both sides or free-text evidence for converted rows. Quotes are checked against the normalized blob at write time.
- The validator accepts converted relations without citations but rejects dangling endpoints, wrong-side versions, bad ranges, and duplicate keys.

## Remaining work

Relation candidate selection, agent proposals, task completion, relation counts, cursor pagination, and UI wiring are separate units.
