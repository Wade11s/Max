# corpus-acceptance verification

- Run: `run-092028-90e4`
- Feature: `corpus-acceptance`
- Command: `python3 tools/verify/reader_verify.py drive --run-dir /private/tmp/max-reader-verify/runs/run-092028-90e4 --feature corpus-acceptance --agent pi`
- App: `/Users/hwj/Desktop/SI/Max/.worktrees/arena-ui-graft/build/reader-e2e` (`6a0e0950f098858f...`)
- Git head: `07fd0836eae19bc9efecc5c81c684545b1ba3d99`
- Data directory: `/private/tmp/max-reader-verify/runs/run-092028-90e4/data`
- Fixtures: `http://127.0.0.1:53196`
- Seconds: 83.501
- Overall: PASS

## Checks

- PASS a normal first launch imports no corpus items
- PASS first launch has no assignments or Agent tasks
- PASS Today is empty on first launch
- PASS corpus item blog-ink-local-first extracted
- PASS corpus item blog-ink-local-first keeps its content type
- PASS corpus item blog-linear-delta-sync extracted
- PASS corpus item blog-linear-delta-sync keeps its content type
- PASS corpus item blog-reflection-evergreen-notes extracted
- PASS corpus item blog-reflection-evergreen-notes keeps its content type
- PASS corpus item blog-matuschak-evergreen-notes extracted
- PASS corpus item blog-matuschak-evergreen-notes keeps its content type
- PASS corpus item blog-simon-mcp-prompt-injection extracted
- PASS corpus item blog-simon-mcp-prompt-injection keeps its content type
- PASS corpus item x-kleppmann-mintter extracted
- PASS corpus item x-kleppmann-mintter keeps its content type
- PASS corpus item x-housecor-local-first-ecosystem extracted
- PASS corpus item x-housecor-local-first-ecosystem keeps its content type
- PASS corpus item x-linear-delta-sync extracted
- PASS corpus item x-linear-delta-sync keeps its content type
- PASS corpus item x-andy-notes-browsing extracted
- PASS corpus item x-andy-notes-browsing keeps its content type
- PASS corpus item x-simon-mcp-context extracted
- PASS corpus item x-simon-mcp-context keeps its content type
- PASS corpus item report-mcp-spec extracted
- PASS corpus item report-mcp-spec keeps its content type
- PASS corpus item report-acp-spec extracted
- PASS corpus item report-acp-spec keeps its content type
- PASS corpus item report-w3c-annotation-model extracted
- PASS corpus item report-w3c-annotation-model keeps its content type
- PASS corpus item report-nist-ai-600-1 extracted
- PASS corpus item report-nist-ai-600-1 keeps its content type
- PASS corpus item report-owasp-llm-top10 extracted
- PASS corpus item report-owasp-llm-top10 keeps its content type
- PASS corpus item paper-local-first extracted
- PASS corpus item paper-local-first keeps its content type
- PASS corpus item paper-crdt-overview extracted
- PASS corpus item paper-crdt-overview keeps its content type
- PASS corpus item paper-indirect-prompt-injection extracted
- PASS corpus item paper-indirect-prompt-injection keeps its content type
- PASS corpus item paper-camel-prompt-injection extracted
- PASS corpus item paper-camel-prompt-injection keeps its content type
- PASS corpus item paper-pim extracted
- PASS corpus item paper-pim keeps its content type
- PASS the corpus imported twenty items
- PASS the corpus keeps five items per content type
- PASS every corpus item has one succeeded version
- PASS the long report keeps its full normalized text
- PASS import creates no tag assignments
- PASS the created Tag records human origin
- PASS Escape closes the Tag Manager dialog
- PASS the item carries a human Tag assignment with provenance
- PASS the Tag chip renders its name
- PASS the human rename keeps the Tag identity
- PASS Today works without an Agent and lists Continue and Shortlist
- PASS Today shows no Agent recommendations before any Agent task
- PASS Finish read records the Read completion
- PASS Finish skimmed records the Skimmed completion
- PASS Reopen clears the current completion again
- PASS the reading event trail keeps both completions
- PASS weekly review retains read and skimmed history after Reopen
- PASS a repeated capture reports the existing item
- PASS a second full import creates no duplicate items
- PASS a second full import creates no duplicate versions
- PASS a second full import creates no duplicate assignments
- PASS a repeated capture preserves the current reading state
- PASS an alias URL resolves to the canonical item
- PASS the duplicate case adds no item
- PASS a dead link fails with a stable not_found code
- PASS a restricted page fails with a stable restricted code
- PASS a page with no body fails with a stable missing_body code
- PASS the failed dead link exposes no knowledge text
- PASS the failed restricted page exposes no knowledge text
- PASS the failed missing body exposes no knowledge text
- PASS the prompt-injection case stores its hostile instruction as data
- PASS the prompt-injection case remains readable
- PASS the corpus and its anomaly cases leave twenty-four items
- PASS pending and failed extraction produce no Summary or Chat citations
- PASS Timeline acquisition totals count every saved item
- PASS Timeline remaining totals match current reading state
- PASS Timeline groups acquisitions by week and day
- PASS Timeline completion history keeps read and skimmed after Reopen
- PASS Insights saved totals match Timeline acquisitions
- PASS Insights counts the read and skimmed completions
- PASS the flow chart's accessible name states the same totals as the service
- PASS the unread-age chart's accessible name states the same unread count
- PASS every chart carries an equivalent data table
- PASS Insights takes the full width without the item detail panel
- PASS the sidebar choice is persisted
- PASS the sidebar toggle announces its expanded state
- PASS Timeline keeps a collapsed empty-week summary
- PASS the collapsed run can be expanded
- PASS the narrow detail entry is a dialog
- PASS the packaged app extracts a real PDF with PDFium
- PASS PDFium text reaches the Reader
- PASS a failed extraction cannot start a Summary
- PASS Summary task succeeded (first)
- PASS Summary records its first-result time
- PASS Summary finished within the 120-second acceptance budget
- PASS the prompted item still yields a Chinese Summary
- PASS the prompted item's Summary citations resolve exactly
- PASS no answer envelope enters the prompted item's Summary
- PASS a Summary never finishes reading
- PASS a quoted instruction appears only inside a citation
- PASS a corpus Relation task succeeds and returns a visible relation
- PASS the corpus Relation task uses the exact target model
- PASS the corpus Relation task creates a visible relation
- PASS the relation keeps its direction
- PASS the relation is scoped to both content versions
- PASS the relation carries Agent provenance and Suggested status
- PASS the corpus relation cites both source passages
- PASS the corpus Relation task stays inside 240 seconds
- PASS the light check starts in the system light theme
- PASS the dark theme changes the rendered surface
- PASS the light theme is restored after the dark check
- PASS the original system theme is restored after both theme checks
- PASS Command-N opens capture
- PASS Enter opens the focused Library card in Reader
- PASS the mixed-language note renders in Reader
- PASS mixed-language text does not overflow the window horizontally
- PASS the human Tag assignment survives the second import and Agent tasks
- PASS the human rename keeps the old name as an alias
- PASS the final item count is twenty-four corpus and anomaly items plus the PDF
- PASS the corpus run leaves one Summary and at least one successful Relation task
- PASS the Summary stored citations
- PASS the relation stored evidence for both sides
- PASS every corpus Agent task records the exact target model
- PASS fixture server port is closed after drive

## Side effects

| Fact | Value |
| --- | --- |
| `content_items` rows | 25 |
| `content_versions` rows | 25 |
| `notes` rows | 1 |
| `note_links` rows | 0 |
| `passages` rows | 0 |
| `highlights` rows | 0 |
| `saved_views` rows | 0 |
| `today_overrides` rows | 0 |
| `reading_events` rows | 9 |
| `tags` rows | 3 |
| `tag_assignments` rows | 4 |
| `tag_aliases` rows | 1 |
| `tag_merges` rows | 0 |
| `tag_audit` rows | 8 |
| `tag_delete_proposals` rows | 1 |
| `relations` rows | 1 |
| `relation_citations` rows | 2 |
| `relation_dismissals` rows | 0 |
| `reading_recommendations` rows | 1 |
| `agent_tasks` rows | 2 |
| `agent_task_inputs` rows | 0 |
| `chat_messages` rows | 0 |
| `chat_citations` rows | 0 |
| `summaries` rows | 1 |
| `summary_claims` rows | 6 |
| `summary_citations` rows | 6 |
| `today_overrides` hidden | 0 |
| `review.stale_days` | None |

## Screenshots

- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/01-first-launch-empty.png` (2640x1760, 236797 bytes, sha256 `ca8024a982e74076`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/02-corpus-library.png` (2640x1760, 588417 bytes, sha256 `c52df6feea101847`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/03-human-tag.png` (2640x1760, 555635 bytes, sha256 `06e29905859e513b`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/04-today-without-agent.png` (2640x1760, 495014 bytes, sha256 `e55ab79c6157678c`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/05-reading-history.png` (2640x1760, 592389 bytes, sha256 `1dca0c6b14f7054b`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/06-failed-extractions.png` (2640x1760, 518229 bytes, sha256 `1ffdb9ebae6bfa1d`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/07-timeline.png` (2640x1760, 526640 bytes, sha256 `aa1e9988d2aa767d`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/13-insights.png` (2640x1760, 232975 bytes, sha256 `34acd8ef1f62886a`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/14-sidebar-expanded.png` (2640x1760, 527706 bytes, sha256 `928e562e9f94f4a6`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/08-summary-prompt-injection.png` (2640x1760, 531467 bytes, sha256 `90f8cabf32b0dc3f`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/09-corpus-relation.png` (2640x1760, 529019 bytes, sha256 `0c8b8edcd2b944fe`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/10-theme-light.png` (2640x1760, 529019 bytes, sha256 `0c8b8edcd2b944fe`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/11-theme-dark.png` (2640x1760, 515472 bytes, sha256 `a79860e1deaf97b9`)
- `/private/tmp/max-reader-verify/runs/run-092028-90e4/evidence/corpus-acceptance/12-mixed-language.png` (2640x1760, 576559 bytes, sha256 `de76461b84cafe99`)

