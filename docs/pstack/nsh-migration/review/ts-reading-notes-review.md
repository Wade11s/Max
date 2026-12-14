# Pure TypeScript reading and Notes review

Reviewer `90a2e5` returned ISSUES and was removed after the parent read the full report.

## Findings and resolution

- The reviewer confirmed that the reading transition table could reach `Object.prototype.constructor` for an unknown action, bypassing validation. Fixed with `Object.hasOwn` plus regression cases for `constructor`, `toString`, `__proto__`, and `hasOwnProperty`. The new assertion fails on the pre-fix code and passes after the fix.
- Converted content-item NoteLinks now read back as `kind: "content"` with `contentId` equal to the linked resource, matching the legacy Go read path. Covered by the bounds test's first link.
- The fixture server no longer lets a query case override an `/article-N` path. `/article-2?case=9` serves case 2, and bad paths return 404.
- Two `as never` casts in seeded test items were replaced with an explicit `ContentItem` return type.
- Forty-five condemned comment lines were deleted across `service.ts` and `reading-notes.test.tsx`.

## Accepted limitations

- Today recommendations stay empty because `LibraryStateV1` has no durable recommendation records. `staleDays` stays 30 because there is no settings record. Both are explicit in the API doc and evidence.
- The Notes stale-revision editor journey and Today recommendations journey stay as named BLOCKED skips, not deleted.
- Unplaced Today candidates keep candidate order rather than Rust's content-id order. This is documented.

## Verification after fixes

`nsh check` and all 41 core/API tests pass. The Timeline cursor fix was independently checked against the Rust source, which names the first unreturned row and drops one row per page boundary. The pure TypeScript cursor names the last returned row.
