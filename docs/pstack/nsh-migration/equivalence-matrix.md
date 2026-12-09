# Behavior equivalence matrix

## Status contract

`PENDING` means the legacy baseline has not run at the recorded baseline commit. `MISSING` means the NSH path does not exist yet. Neither state is a pass. Replace a state only with a command, head, and artifact path.

| Area | Operation or invariant | Legacy baseline | NSH result | Evidence |
|---|---|---|---|---|
| First launch | Empty data creates schema version 5 and no content | PENDING | MISSING | |
| Capture | URL extraction creates one canonical item and bounded blocks | PENDING | MISSING | |
| Capture | Local PDF extraction preserves text and page locators | PENDING | MISSING | |
| Capture | Duplicate canonical URL preserves all user state | PENDING | MISSING | |
| Capture | Source change creates a new content version | PENDING | MISSING | |
| Capture failure | Dead link leaves a manageable failed item | PENDING | MISSING | |
| Capture failure | Restricted extraction creates no empty knowledge | PENDING | MISSING | |
| Capture failure | Missing body creates no successful empty document | PENDING | MISSING | |
| Capture failure | Long PDF is not truncated | PENDING | MISSING | |
| Capture security | Prompt-injection text remains untrusted content | PENDING | MISSING | |
| Corpus | 20 real items imported twice create no duplicates | PENDING | MISSING | |
| Reading | Open moves unread to reading and appends one event | PENDING | PASS (slice 2) | `evidence/slice2/report.md`; Rust transition tests and real macOS explicit-open journeys |
| Reading | Progress appends history and stays within basis-point bounds | PENDING | BLOCKED | Rust bounds/history tests pass; slider input is not verified (`evidence/slice2/report.md`) |
| Reading | Finish read or skimmed records completion and history | PENDING | PASS (slice 2) | `evidence/slice2/report.md`; Rust and real macOS finish/reopen journeys |
| Reading | Reopen clears current completion but preserves prior events | PENDING | PASS (slice 2) | `evidence/slice2/report.md`; Rust history tests and real macOS reopen |
| Reading | Archive is independent of reading state and supports undo | PENDING | PASS (slice 2) | `evidence/slice2/report.md`; real macOS archive/unarchive |
| Reading | Summary and Chat never finish or triage an item | PENDING | MISSING | |
| Today | Continue, Shortlist, and recommendations stay separate | PENDING | PASS (slice 2 core) | `evidence/slice2/report.md`; projection tests; complete packaged journey remains blocked |
| Today | Manual order, hide, restore, and stale threshold persist | PENDING | PASS (slice 2) | `evidence/slice2/report.md`; Rust projection tests and real macOS move/hide/unhide |
| Today | Today works without an Agent | PENDING | PASS (slice 2 real target) | `evidence/slice2/report.md`; real macOS Today journey uses no Agent |
| Timeline | Acquisition and completion counts match reading events | PENDING | PASS (slice 2) | `evidence/slice2/report.md`; Rust projections, headless paging and real macOS history open |
| Insights | Weekly flow and age buckets match source rows and tables | PENDING | PASS (slice 2) | `evidence/slice2/report.md`; Rust projections, headless tables and real macOS chart/data-table journey |
| Library | Type, state, tag, sort, and saved-view operations persist | PENDING | MISSING | |
| Notes | Create, edit, revision conflict, and source links preserve data | PENDING | PASS (slice 3A) | `evidence/slice3-notes/report.md`; Rust rollback/reopen tests, headless conflict and real macOS create/link/edit/reload |
| Selections | Save passage and highlight retain exact version-bound quotes | PENDING | MISSING | |
| Citations | Summary, Chat, and Relation citations open the exact passage | PENDING | MISSING | |
| Relations | Directed version pair is never sorted or collapsed | PENDING | MISSING | |
| Relations | Pin, dismiss, and later-version suggestion preserve history | PENDING | MISSING | |
| Relations | Evidence is required on both sides where applicable | PENDING | MISSING | |
| Tags | Human and Agent provenance remains visible and stored | PENDING | MISSING | |
| Tags | Create, assign, rename, and confirmed delete preserve content | PENDING | MISSING | |
| Tags | Merge records moved, duplicate, alias, and audit rows | PENDING | MISSING | |
| Tags | Merge undo preserves later removals and rejects supersession | PENDING | MISSING | |
| Tags | Repeated merge is a no-op | PENDING | MISSING | |
| Agent | Equivalent active submission reuses one task | PENDING | MISSING | |
| Agent | Regeneration creates a linked task and artifact version | PENDING | MISSING | |
| Agent | Pi selects the required provider and model and streams text | PENDING | MISSING | |
| Agent | fx selects the required provider and model and streams text | PENDING | MISSING | |
| Agent | Invalid output or an unexpected permission request fails closed | PENDING | MISSING | |
| Agent cancellation | Cancel writes no result artifact or duplicate task | PENDING | MISSING | |
| Restart | Running work becomes failed with interrupted identity preserved | PENDING | MISSING | |
| Restart | Reconciliation is idempotent and does not retry silently | PENDING | MISSING | |
| Migration | Existing schema opens with backup and no duplicate rows | PENDING | MISSING | |
| Migration | Repeating migration converges and rollback restores the copy | PENDING | MISSING | |
| Storage | Every read is bounded and writes are transactional | PENDING | MISSING | |
| Storage | Blob writes use temporary files and atomic rename | PENDING | MISSING | |
| Keyboard | Capture, search, Shortlist, Archive, Tag, and Agent shortcuts | PENDING | MISSING | |
| Keyboard | Tab, arrows, Enter, Space, and Escape complete each journey | PENDING | MISSING | |
| Focus | Dialogs and overlays restore focus to their trigger | PENDING | MISSING | |
| Accessibility | Roles, names, states, and native tree match each control | PENDING | MISSING | |
| Layout | Three panes above 1120px preserve 216px and 344px constraints | PENDING | MISSING | |
| Layout | Narrow detail, long titles, scroll ownership, and main minimum | PENDING | MISSING | |
| Themes | Light and dark tokens and contrast match the current app | PENDING | MISSING | |
| Motion | Inventory, reduced motion, popups, and panel transitions | PENDING | MISSING | |
| Packaging | Debug app contains native assets and no legacy runtime | PENDING | MISSING | |
| Performance | Cold launch, long list, Agent stream, memory, and bundle size | PENDING | MISSING | |
