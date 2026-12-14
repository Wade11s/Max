# Behavior equivalence matrix

Status key: PASS measured at baseline, FAIL measured failing at baseline, UNMEASURED no baseline evidence, with the reason named. Run ids refer to scratch evidence folders.

| Area | Behavior | Baseline evidence | Status |
| --- | --- | --- | --- |
| Startup | Empty first launch creates empty DB, no corpus import | bl-corpus-1 checks 3 to 5; benchmark-launch emptyFirstLaunch x5 | PASS |
| Startup | Schema migrations 1 to 5 applied, integrity and FK clean | normalized dumps of 9 preserved DBs | PASS |
| Capture | URL capture with Auto type inference, extraction succeeds | bl-capture-inbox, bl2-capture | PASS |
| Capture | Duplicate URL keeps one canonical item, toast reported | bl-capture-inbox; corpus second import | PASS |
| Capture | Alias/redirect URL resolves to canonical item | bl-corpus-1 anomaly-duplicate | PASS |
| Capture | Dead link records not_found, no knowledge text | bl-corpus-1 | PASS |
| Capture | Restricted page records restricted, no knowledge text | bl-capture-inbox, bl-corpus-1 | PASS |
| Capture | Missing body records missing_body | bl-corpus-1 | PASS |
| Capture | Prompt-injection text stored as data, citation may quote it, no instruction followed | bl-corpus-1 summary checks | PASS |
| Capture | Local PDF import through ImportPDFPath, PDFium text reaches Reader | bl-corpus-1 pdfium checks (generated 1-page PDF, 7359 chars) | PASS with fixture caveat |
| Capture | Native Choose PDF file picker end to end | Automation socket cannot drive it (feature doc) | UNMEASURED: manual check needed |
| Capture | 100-page PDF extraction and timing | Default fixture absent in this worktree; driver generated a smoke PDF | UNMEASURED |
| Capture | Live public URL capture | Fixture server and collected corpus used; scripts --live not run | UNMEASURED |
| Reader | Open marks unread to reading, renders normalized text | bl-reader-controls, bl2-reader | PASS |
| Reader | Progress 50% records 5000 bps | bl-reader-controls | PASS |
| Reader | Finish read, Finish skimmed, Reopen, completion history survives reopen | bl-reader-controls; bl-corpus-1 reading-history | PASS |
| Reader | Archive independent of completion, Undo restores | bl-reader-controls | PASS |
| Reader | Failed extraction shows failure state and retry, no Reader body | bl-capture-inbox 04 screenshot check | PASS |
| Today | Continue plus Shortlist sources, manual order, hide and restore, stale threshold edit | bl-today-queue, bl2-today; bl-corpus-1 | PASS |
| Today | Works with zero Agent tasks and no recommendations before any task | bl-corpus-1 today-without-agent | PASS |
| Library | Type filter, saved view save/apply/pin/delete, items preserved | bl-library-views, bl2-library | PASS |
| Library | Reading-state filter, tag filter, sort, pagination at 30 | Seed perf correctness: library filter count 30, oldest sort checked | PASS via seeded perf DB only; real-app journey does not cover state/tag/sort selects |
| Notes | Note create, revisions, global list, open cited passage marks block | bl-notes-selections, bl2-notes | PASS |
| Selections | Save Passage, Highlight, Note from selection with typed sources | bl-notes-selections | PASS |
| Selections | Tag a saved passage, Relation from selection toolbar | Feature doc lists them; drive covers passage/highlight/note only | UNMEASURED in real app |
| Tags (human) | Create, assign with human origin, rename keeps id and alias | bl-corpus-1 human-tag checks | PASS |
| Tags (agent) | Agent create/assign/merge with provenance and task id, idempotent repeat | bl-relations-pi, bl-relations-fx, bl2 | PASS |
| Tags (agent) | Merge undo from audit list | relations journeys | PASS |
| Tags (agent) | Delete is proposal only until user confirms; content preserved | relations journeys | PASS |
| Tags | 1000 assignments seed, merge/undo counts restored | bl-relations-perf, 5 samples | PASS (timing inconclusive) |
| Relations | Suggested with rationale, both-side exact citations, direction and version scope | pi, fx, corpus journeys | PASS |
| Relations | Pin prioritizes, counts on cards follow reading commands | relations journeys | PASS |
| Relations | Dismiss remembers directed version pair; later version can suggest again | relations journeys | PASS |
| Relations | No readable neighbor settles succeeded with no relation | relations journeys | PASS |
| Relations | Recommendations separate from Continue/Shortlist, dismissable | relations journeys | PASS |
| Timeline | Acquisition totals, remaining, week/day groups, completion history after reopen | bl-corpus-1; seeded perf correctness | PASS |
| Insights | Saved/finished totals match service, charts role img with aria-labels, data tables, no-detail layout | bl-corpus-1 | PASS |
| Agent pi | Disclosure gate before first run, pi default recorded | bl-agent-pi, bl2-agent-pi | PASS |
| Agent pi | Summary v1, regenerate v2+, Chinese claims, every claim cited, citations open exact slices | both pi runs (6 summaries each) | PASS |
| Agent pi | Chat turns, selection context consumed after submit, citations, coverage label iff partial | both pi runs | PASS |
| Agent pi | Streaming answer visible before finish, no envelope syntax on screen or stored | both pi runs | PASS |
| Agent pi | Cancel writes no reply and no summary | both pi runs | PASS |
| Agent pi | Save Summary and Chat reply to Note only by user action | both pi runs | PASS |
| Agent pi | Changing default agent starts no task | both pi runs | PASS |
| Agent pi | Restart mid-task: failed/interrupted, no artifact, no auto-retry, panel wording | restart evidence 15/15 on both runs | PASS |
| Agent fx | Summary and Chat through visible settings | bl-agent-fx and bl-agent-fx2 both fail at selection timeout; only summarize default persisted | FAIL at baseline |
| Agent fx | Relations through visible settings | bl-relations-fx 45/45 | PASS |
| Agent fx | Bootstrap notices never enter artifacts | bl-relations-fx (Summary/Chat unproven) | PASS for relations only |
| Corpus | 20 items, 5 per type, imported twice with no duplicates and state preserved | bl-corpus-1 (127 checks) | PASS |
| Corpus | Six anomaly paths (duplicate, dead, restricted, long, missing, injection) | bl-corpus-1 (long = NIST text >100000 bytes via HTML route) | PASS |
| Corpus | Collector live refetch at this commit | Collected cache reused; lock manifestVersion 1.1.0 vs manifest 1.2.0 | UNMEASURED |
| Themes | Light and dark rendered surfaces, system setting restored | bl-corpus-1 theme checks with oklch values | PASS |
| Keyboard | Command-N capture, Enter opens focused card, Escape closes dialogs, Escape focus return | corpus and agent drives | PASS |
| A11y | Sidebar aria-expanded and persisted choice | bl-corpus-1 | PASS |
| A11y | Chart accessible names and equivalent data tables | bl-corpus-1 (17 table rows) | PASS |
| A11y | Chart keyboard pick, crosshair, live region, Escape clears pick | Frontend DOM tests (log 05), not real-app drive | UNMEASURED in real app |
| A11y | Reduced motion | CSS read (prefers-reduced-motion block); no drive toggles it | UNMEASURED |
| A11y | IME composition (pinyin) in chat input | DOM test only (feature doc) | UNMEASURED: manual |
| A11y | Copy and Regenerate answer buttons | DOM tests only; driver does not click them | UNMEASURED in real app |
| Layout | Default window 1320 CSS px: three-region layout, screenshots | All journeys at 2640x1760 physical | PASS |
| Layout | Below 1120px detail becomes overlay dialog | CSS media query read; dialog role verified by toggle at default width | UNMEASURED: no resized-window screenshot |
| Layout | Below 860px and 760px breakpoints | CSS read only | UNMEASURED |
| Mixed language | Chinese note and English UI, no horizontal overflow | bl-corpus-1 (overflow 0) | PASS |
| Long list | 1000 items: Today/Timeline/Library refresh budgets and counts | Legacy perf section, 5 samples each | PASS budget; timing INCONCLUSIVE under load |
| Legacy harness | scripts/reader-e2e workflow scenario | Fails at missing progress-50, downstream restart checks fail | FAIL at baseline (harness) |
| Cold launch | Packaged median 0.861 s, 5 samples, empty first launch verified | benchmark-launch log 52 | PASS budget; timing INCONCLUSIVE under load |
| Memory | RSS idle 125952 KiB, after capture 163392 KiB, footprint 38.8M | bl-mem, single samples | PASS as order-of-magnitude only |
| Package | 33.66 MiB bundle, assets and notices verified, codesign strict | logs 16 and 17 | PASS |

## Migration gate reading

An NSH unit is equivalent only when its row passes against the preserved DBs and a fresh real-app drive with the same checks. Rows marked FAIL at baseline (fx Summary/Chat selection, legacy workflow harness) need a decision before that unit migrates: reproduce the legacy behavior including the defect, or fix it as a named behavior change with its own test. Rows marked UNMEASURED need a manual or new-driver baseline before they can gate anything.
