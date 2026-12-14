# Behavior equivalence matrix

Status contract: `PASS` has a command and an artifact at the recorded head.
`FAIL` reproduces a defect. `BLOCKED` is a measured gap with the missing input
named. `NOT_MEASURED` and `NOT_IMPLEMENTED` never count as passes.

Final code head: `f5db3f1`. Acceptance run:
`.scratch/nsh-migration/runs/acceptance/20261214T105115Z` (17 PASS, 1 manual
smoke). Evidence pages are under `docs/pstack/nsh-migration/evidence/`.

| Area | Operation or invariant | Result | Evidence |
| --- | --- | --- | --- |
| First launch | Empty data creates an empty generation store, no content | PASS | Headless `App.test.tsx` empty journeys; packaged `packaged-empty-*.png` |
| Capture | URL extraction creates one canonical item and bounded blocks | PASS | Packaged 7/7 rows; `src/core/service.test.tsx` |
| Capture | Local PDF extraction preserves text and page locators | PASS | `App.test.tsx` PDF picker journey with the generated two-page PDF; `core.test.tsx` 7,359-rune fixture |
| Capture | Duplicate canonical URL preserves all user state | PASS | Corpus `duplicate redirect converges`; duplicate service tests |
| Capture | Source change creates a new content version | PASS | Details Refresh calls the same immutable retry path; a failed refresh keeps the readable version and appends a failed attempt |
| Capture failure | Dead link leaves a manageable failed item | PASS | Corpus `dead link reports a failed outcome`; `not_found` |
| Capture failure | Restricted extraction creates no empty knowledge | PASS | Corpus `restricted ... restricted`; no blocks |
| Capture failure | Missing body creates no successful empty document | PASS | Corpus `missing-body` holds the original and stores no text |
| Capture failure | Long PDF is not truncated | PASS | Corpus NIST text at 160,142 characters |
| Capture security | Prompt-injection text remains untrusted content | PASS | Corpus `injection text stored and quoted verbatim`; Agent prompt wraps blocks as untrusted with a nonce |
| Corpus | 20 real items imported twice create no duplicates | PASS | `evidence/corpus.md`, 20 items/20 versions after both imports |
| Corpus | Six anomaly paths | PASS | `evidence/corpus.md`, 50/50 checks |
| Reading | Open moves unread to reading and appends one event | PASS | Reading transition tests; real macOS reader journeys |
| Reading | Progress appends history and stays within basis-point bounds | PASS | Core bounds tests; packaged Progress slider spans the row (visual) |
| Reading | Finish read or skimmed records completion and history | PASS | Headless and macOS reading-controls journeys |
| Reading | Reopen clears completion but preserves prior events | PASS | Headless and macOS reopen journeys |
| Reading | Archive is independent and supports undo | PASS | macOS archive/unarchive |
| Reading | Summary and Chat never finish or triage an item | PASS | Agent UI tests; Summary/Chat are separate task kinds |
| Today | Continue, Shortlist, and recommendations stay separate | PASS | Today surfaces suggested `readingRecommendations` with the stored reason and a Dismiss action; dismissed rows disappear and persist |
| Today | Manual order, hide, restore, stale threshold persist | PASS | Core and macOS Today journeys |
| Today | Today works without an Agent | PASS | Today snapshot reads no Agent task |
| Timeline | Acquisition and completion counts match reading events | PASS | Timeline projections and macOS history open |
| Insights | Weekly flow and age buckets match source rows | PASS | Insights projections, tables and macOS chart journey |
| Library | Type, state, tag, sort and saved-view operations persist | PASS | Saved-views suite and macOS saved-view journey |
| Library | Pages at 30 items and reaches older rows | PASS | Paging core test with 35 items; headless Load more journey |
| Notes | Create, edit, revision conflict, source links preserve data | PASS | Notes unit, headless and macOS create/link/edit/reload |
| Selections | Save passage and highlight retain exact version-bound quotes | PASS | Packaged selection row; macOS pointer and keyboard selection |
| Citations | Agent citation opens the exact passage | PASS | Packaged citation row; macOS citation paint and reveal |
| Relations | Directed version pair is never sorted or collapsed | PASS | Relations unit tests; converter direction checks |
| Relations | Pin, dismiss, later-version suggestion preserve history | PASS | Relations unit and macOS pin/dismiss journey |
| Relations | Evidence is required on both sides | PASS | `suggestRelation` validation, parser and store tests |
| Relations | Agent Find connections proposes evidence-bound suggestions | PASS | `evidence/relations-live.md`; real Pi and fx runs with `openrouter/meta/muse-ember-1.1:free` stored suggested relations |
| Tags | Human and Agent provenance remains visible and stored | PASS | Tags unit tests and Details UI journeys |
| Tags | Create, assign, rename, confirmed delete preserve content | PASS | Tags unit and macOS journey |
| Tags | Merge records moved, duplicate, alias, audit rows | PASS | Tags merge/undo tests; converter counts |
| Tags | Merge undo preserves later removals and rejects supersession | PASS | Tags unit tests |
| Tags | Repeated merge is a no-op | PASS | Tags unit tests |
| Agent | Equivalent active submission reuses one task | PASS | Agent task unit and API tests |
| Agent | Regeneration creates a linked task and artifact version | PASS | Agent task tests and live evidence |
| Agent | Pi selects the required provider and model and streams text | PASS | `evidence/ts-agent-runner-live.md`, real packaged Pi run at magpie/dgx-spark/Inkling-2-Mini |
| Agent | fx selects the required provider and model and streams text | PASS | `evidence/ts-agent-runner-live.md`, real packaged fx run |
| Agent | Invalid output or unexpected permission fails closed | PASS | Adapter tests: strict envelopes, permission refusal, identity checks |
| Agent cancellation | Cancel writes no result artifact or duplicate task | PASS | `evidence/relations-live.md`; packaged UI Cancel left a cancelled Chat task with the user turn only |
| Restart | Running work becomes failed with interrupted identity | PASS | Live restart evidence; reconciliation tests |
| Restart | Reconciliation is idempotent and does not retry silently | PASS | Reconciliation tests and live restart |
| Migration | Existing schema opens with backup and no duplicate rows | PASS | `evidence/ts-offline-migration.md`; 9/9 libraries, backup hash proof |
| Migration | Repeating migration converges and rollback restores the copy | PASS | Byte-identical double conversion; interrupted-generation recovery 2->1 |
| Migration | Operator library converts read-only | PASS for an empty library | `evidence/operator-library.md`; source hash unchanged, store valid with 0 items |
| Migration | Agent reading recommendations and their dismissals survive | PASS | `readingRecommendations[]` keeps all 3 rows including the dismissed one; validator and offline proof counts match |
| Storage | Every read is bounded and writes are transactional | PASS | Store tests; single serialized writer |
| Storage | Blob writes use temporary files and atomic rename | PASS | Store/blob tests; data contract |
| Keyboard | Capture, search, Shortlist, Archive, Tag and Agent shortcuts | PASS | `mod+n`, `mod+f`, `mod+shift+t`, `mod+shift+s`, `mod+shift+a`, and `mod+shift+g` covered by headless and real macOS journeys, including the narrow overlay |
| Keyboard | Tab, arrows, Enter, Space and Escape complete journeys | PASS | macOS keyboard select-all, dialog Escape, chart arrows; packaged Tab/Return Capture |
| Focus | Dialogs and overlays restore focus to their trigger | PASS | Headless dialog focus test; macOS Escape/return journey |
| Accessibility | Roles, names, states and native tree match controls | PASS | `evidence/ui/accessibility.json`; macOS AX assertions |
| Layout | Three panes above 1120px keep 216px and 344px | PASS | macOS layout journey; narrow overlay |
| Layout | Narrow detail, long titles, scroll ownership, main minimum | PASS | `evidence/ui/narrow-*.png`, `long-title.png`, packaged equivalents |
| Themes | Light and dark tokens and contrast match the app | PASS | `evidence/ui/empty-light.png`, `empty-dark.png`, packaged equivalents |
| Motion | Inventory, reduced motion, popups, panel transitions | PASS | `evidence/motion.md`; normal Button transition and Dialog Fade are present, reduced motion emits no transition and Dialog animation None; PID-isolated 60 fps audit measured 4 normal fade frames and 0 reduced-motion intermediate frames |
| Packaging | Debug app contains native assets and no legacy runtime | PASS | Final package 56,261,877 bytes; strict codesign; no Go/MyGo/React/Rust/Node |
| Performance | Cold launch, long list, Agent stream, memory, bundle size | PASS with limiter | `perf.json`: process start 154.0-200.8ms, first AX 1.11-1.49s, idle RSS 137,568-142,240KiB, one 30-item page from 1,000 items, 53.65MiB bundle; AX snapshot is the limiter |

## Known gaps

- A fresh checkout has no preserved schema-5 copies. `acceptance.sh` records an explicit offline-proof SKIP until those operator-provided inputs exist.
- The operator's legacy library is empty. The read-only conversion succeeded
  with zero items, so a populated operator library remains untested.
- Packaged live Summary and a packaged streamed Chat answer are not claimed by
  the final acceptance run. Live discovery is proven for Pi and fx through the
  packaged live entry. Pi also passed the shipped packaged UI path; the shipped
  fx Find connections button path remains unproven. Live Chat cancellation is
  proven.
- The 1,000-assignment Tag merge timing gate is not part of the current
  acceptance script. Correctness and undo remain covered by tests.
