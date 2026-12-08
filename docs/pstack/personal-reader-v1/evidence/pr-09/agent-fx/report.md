# agent-summary-chat verification

- Run: `final-fx`
- Feature: `agent-summary-chat`
- Command: `python3 tools/verify/reader_verify.py drive --run-dir /private/tmp/max-reader-verify/runs/final-fx --feature agent-summary-chat --agent fx`
- App: `/Users/hwj/Desktop/SI/Max/.worktrees/pr-09-package/build/package/darwin-arm64/Max Reader.app/Contents/MacOS/Max Reader` (`25811322bcb01680...`)
- Git head: `df7e8dca5b1f43cd774e1405104c5e086a38ddfa`
- Data directory: `/private/tmp/max-reader-verify/runs/final-fx/data`
- Fixtures: `http://127.0.0.1:53922`
- Seconds: 135.908
- Overall: PASS

## Checks

- PASS Agent fixture extracted
- PASS provider disclosure names the provider before first use
- PASS no Summary can start before disclosure
- PASS Pi is the default Agent for Summary and Chat
- PASS the fx executable is on PATH
- PASS the visible Agent settings select fx for Summary and Chat
- PASS Summary task succeeded (first)
- PASS Summary records its first-result time
- PASS Summary finished within the 120-second acceptance budget
- PASS the first Summary is version 1
- PASS the Summary stores Agent and model identity
- PASS the task stores the requested provider and model
- PASS fx reported the exact target model at runtime
- PASS the Summary is written in Chinese
- PASS every Summary claim has a citation
- PASS every Summary citation resolves to its exact source slice
- PASS citation 1 opens the exact source quote
- PASS citation 2 opens the exact source quote
- PASS citation 3 opens the exact source quote
- PASS citation 4 opens the exact source quote
- PASS citation 5 opens the exact source quote
- PASS citation 6 opens the exact source quote
- PASS Summary task succeeded (regenerate)
- PASS Summary records its first-result time
- PASS Summary finished within the 120-second acceptance budget
- PASS Regenerate creates a new Summary version and resource
- PASS Regenerate creates a new task
- PASS SQLite stores both Summary versions
- PASS the selected text is visible in Agent Chat
- PASS the Ask control submits a Chat task
- PASS Chat stores the visible question and reply
- PASS the Chat reply is written in Chinese
- PASS the assistant message stores Agent and model identity
- PASS the Chat reply carries citations
- PASS every Chat citation resolves to its exact source slice
- PASS no answer envelope enters a Summary or Chat artifact
- PASS fx bootstrap notices never enter an artifact
- PASS citation 1 opens the exact source quote
- PASS citation 2 opens the exact source quote
- PASS submitting the question consumes the selected passage
- PASS the Ask control submits a Chat task
- PASS a second Chat turn appends to the same visible history
- PASS the second Chat reply carries citations
- PASS every second-turn Chat citation resolves to its exact source slice
- PASS citation 1 opens the exact source quote
- PASS the panel still shows the Summary while Chat grows
- PASS saving a Summary to a Note keeps claims and Agent identity
- PASS saving a Chat reply to a Note keeps Agent identity
- PASS the Ask control submits a Chat task
- PASS a cancelled task has no result resource
- PASS cancellation leaves only the question and writes no Chat reply
- PASS cancellation writes no Summary
- PASS changing the default Agent starts no task
- PASS Summary task succeeded (regenerate)
- PASS Summary records its first-result time
- PASS Summary finished within the 120-second acceptance budget
- PASS Summary sample 3 has valid citations
- PASS Summary task succeeded (regenerate)
- PASS Summary records its first-result time
- PASS Summary finished within the 120-second acceptance budget
- PASS Summary sample 4 has valid citations
- PASS Summary task succeeded (regenerate)
- PASS Summary records its first-result time
- PASS Summary finished within the 120-second acceptance budget
- PASS Summary sample 5 has valid citations
- PASS Summary task succeeded (regenerate)
- PASS Summary records its first-result time
- PASS Summary finished within the 120-second acceptance budget
- PASS Summary sample 6 has valid citations
- PASS all six Summary requests created valid versions
- PASS fixture server port is closed after drive

## Side effects

| Fact | Value |
| --- | --- |
| `content_items` rows | 1 |
| `content_versions` rows | 1 |
| `notes` rows | 2 |
| `note_links` rows | 0 |
| `passages` rows | 0 |
| `highlights` rows | 0 |
| `saved_views` rows | 0 |
| `today_overrides` rows | 0 |
| `reading_events` rows | 8 |
| `tags` rows | 0 |
| `tag_assignments` rows | 0 |
| `tag_aliases` rows | 0 |
| `tag_merges` rows | 0 |
| `tag_audit` rows | 0 |
| `tag_delete_proposals` rows | 0 |
| `relations` rows | 0 |
| `relation_citations` rows | 0 |
| `relation_dismissals` rows | 0 |
| `reading_recommendations` rows | 0 |
| `agent_tasks` rows | 10 |
| `agent_task_inputs` rows | 3 |
| `chat_messages` rows | 5 |
| `chat_citations` rows | 3 |
| `summaries` rows | 6 |
| `summary_claims` rows | 36 |
| `summary_citations` rows | 37 |
| `today_overrides` hidden | 0 |
| `review.stale_days` | None |

## Agent timing samples

| Request | Kind | First result (s) | Total (s) | Wall (s) | Task |
| --- | --- | --- | --- | --- | --- |
| 2 | summarize | 10.425 | 15.0 | 15.725 | `tk_M5VJGORCFQCR4IS3ZNVYGCYSPA` |
| 3 | summarize | 16.581 | 21.0 | 20.624 | `tk_SBEPL44MFL4PW6C2WP4KRCPKS5` |
| 4 | summarize | 13.246 | 18.0 | 19.179 | `tk_4CH2ZO3OHTACFYIURY7L6LJBWK` |
| 5 | summarize | 14.687 | 20.0 | 20.587 | `tk_K5BMGOWBQT37YKGPDOG7AIO7YS` |
| 6 | summarize | 13.378 | 18.0 | 18.775 | `tk_UFMZMZWWZVBX6PYCFOJGEHCXUG` |

These are local records for one target model. They are not a model speed comparison.

## Screenshots

- `/private/tmp/max-reader-verify/runs/final-fx/evidence/agent-summary-chat/01-agent-disclosure.png` (2640x1696, 354136 bytes, sha256 `c5055dd1175b29c2`)
- `/private/tmp/max-reader-verify/runs/final-fx/evidence/agent-summary-chat/02-agent-enabled.png` (2640x1696, 346316 bytes, sha256 `23fdc972b25892cb`)
- `/private/tmp/max-reader-verify/runs/final-fx/evidence/agent-summary-chat/03-summary.png` (2640x1696, 386969 bytes, sha256 `6270294863f291a0`)
- `/private/tmp/max-reader-verify/runs/final-fx/evidence/agent-summary-chat/04-citation-open.png` (2640x1696, 391134 bytes, sha256 `e747ab2a7c35ecc1`)
- `/private/tmp/max-reader-verify/runs/final-fx/evidence/agent-summary-chat/05-agent-chat.png` (2640x1696, 539999 bytes, sha256 `add0b02f4e28ccef`)
- `/private/tmp/max-reader-verify/runs/final-fx/evidence/agent-summary-chat/06-running.png` (2640x1696, 356546 bytes, sha256 `14d4bbb73018f80a`)
- `/private/tmp/max-reader-verify/runs/final-fx/evidence/agent-summary-chat/07-cancelled.png` (2640x1696, 356563 bytes, sha256 `0c2b96f77dffc831`)
- `/private/tmp/max-reader-verify/runs/final-fx/evidence/agent-summary-chat/08-agent-switch.png` (2640x1696, 376373 bytes, sha256 `1a197e928247c9c7`)
- `/private/tmp/max-reader-verify/runs/final-fx/evidence/agent-summary-chat/09-restart-running.png` (2640x1696, 363523 bytes, sha256 `7621f18ab45e930f`)

