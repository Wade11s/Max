# Pure TypeScript Tags and Relations UI review

Reviewer `585d94` returned ISSUES and was removed after the parent read the full report.

## Findings and resolution

- Mutation completions were not item-guarded, so a slow tag or relation command could write its status, error or cleared draft onto a newly selected item. Every mutation now captures the current item and updates UI only while that item is still selected. Core writes always used captured ids, so this was stale UI state rather than data corruption.
- `selectItem` could leave loading flags stuck and the relation form could pair a new item with the old snapshot version. Selection now resets loading and busy flags, and the form refuses a snapshot that does not belong to the selected item.
- Rename, merge and delete editors are now mutually exclusive. Their cancel and confirm buttons have distinct accessible names.
- Relation citation buttons now expose selected state, matching saved and Agent citation buttons.
- `RELATION_TYPES` and `isTagActive` are re-exported from the core boundary instead of being duplicated in the shell.
- Relation rationale and evidence are trimmed before submission, matching tag names.

## Accepted remaining gaps

The new suites do not yet drive incoming-direction citations, duplicate suggest, empty-field validation, cancel paths, item-switch during flight, or narrow-overlay rendering of the new panels. These are recorded as coverage gaps, not passes. The wide-pane and overlay prop lists were verified identical by inspection, and the existing overlay journey still passes.

## Verification after fixes

`nsh check`, 3 new headless journeys, 13 existing headless journeys with the same 2 BLOCKED skips, and 3 new real macOS journeys all pass. No comments or suppressions were introduced in the panels or tests.
