# Pure TypeScript Tags and Relations UI evidence

## Goal

Wire Tags and Relations into the existing Details panel through the real TypeScript service, and prove the behavior in headless and real macOS journeys without regressing the existing suites.

## Verified results

- New headless suite: 3 of 3 pass. Tags create-and-assign, duplicate assign stays one chip, rename, remove, merge, and confirmed delete. Relations suggest, pin, dismiss. Relation citation activation paints exactly its stored quote range and leaves the neighbouring span untouched.
- New real macOS suite: 3 of 3 pass with the same behaviors.
- Existing headless suite: 13 pass with the same 2 named BLOCKED skips.
- Existing real macOS suite: 12 of 12 pass from a freshly seeded store.
- Converted-library probe: 7 tags including merged and agent origins, 3 merges, 24 audit rows, 4 directed relations and 8 two-sided citations all read back through the real service. One merged duplicate assignment is hidden from the default list, matching the legacy join semantics.

## User-visible behavior

Tags show assignment origin and support create-and-assign, rename, remove, merge and confirmed delete. Relations show direction, type, status, rationale and evidence. Suggested rows can be pinned or dismissed, and dismissed rows stay visible. Current-side stored citations activate the existing reveal-and-highlight path. Failures render as panel alerts without clearing loaded data.

## Defect found and fixed during integration

Deleting a merge target correctly returns `conflict: tag ... is the target of 1 merge(s)`. The panel surfaces it and keeps the chip. The test now asserts that behavior and deletes a disposable tag with confirmation.

## Notes

An early regression run failed because a reused store predated the new required tag collections and was rejected by the fail-closed validator. Reseeding with the current code resolved it. This is expected migration behavior, not a UI defect.
