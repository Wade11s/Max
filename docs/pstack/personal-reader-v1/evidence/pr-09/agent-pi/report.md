# agent-summary-chat verification

- Run: `final-pi`
- Feature: `agent-summary-chat`
- Command: `python3 tools/verify/reader_verify.py drive --run-dir /private/tmp/max-reader-verify/runs/final-pi --feature agent-summary-chat --agent pi`
- App: `/Users/hwj/Desktop/SI/Max/.worktrees/pr-09-package/build/package/darwin-arm64/Max Reader.app/Contents/MacOS/Max Reader` (`25811322bcb01680...`)
- Git head: `df7e8dca5b1f43cd774e1405104c5e086a38ddfa`
- Data directory: `/private/tmp/max-reader-verify/runs/final-pi/data`
- Fixtures: `http://127.0.0.1:53219`
- Seconds: 132.924
- Overall: PASS

## Checks

- PASS Agent fixture extracted
- PASS provider disclosure names the provider before first use
- PASS no Summary can start before disclosure
- PASS Pi is the default Agent for Summary and Chat
- PASS Summary task succeeded (first)
- PASS Summary records its first-result time
- PASS Summary finished within the 120-second acceptance budget
- PASS the first Summary is version 1
- PASS the Summary stores Agent and model identity
- PASS the task stores the requested provider and model
- PASS pi reported the exact target model at runtime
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
- PASS citation 1 opens the exact source quote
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
| `chat_citations` rows | 2 |
| `summaries` rows | 6 |
| `summary_claims` rows | 35 |
| `summary_citations` rows | 39 |
| `today_overrides` hidden | 0 |
| `review.stale_days` | None |

## Agent timing samples

| Request | Kind | First result (s) | Total (s) | Wall (s) | Task |
| --- | --- | --- | --- | --- | --- |
| 2 | summarize | 19.893 | 24.0 | 23.38 | `tk_A4CCE2E5XLJ2DLJGSHMCCUDRI4` |
| 3 | summarize | 7.488 | 12.0 | 11.995 | `tk_7OVXW7QJPUKIOQIUO4IXK7DEZU` |
| 4 | summarize | 4.463 | 11.0 | 11.027 | `tk_KB6X7VJHHFWRF3NNQ5OBVSOTXC` |
| 5 | summarize | 29.287 | 34.0 | 34.434 | `tk_5KIHH42OFYGQDYTDOJYUYPHEUI` |
| 6 | summarize | 10.993 | 15.0 | 14.842 | `tk_6GCSSWFMAOMGJLRBY7XMR75JQV` |

These are local records for one target model. They are not a model speed comparison.

## Screenshots

- `/private/tmp/max-reader-verify/runs/final-pi/evidence/agent-summary-chat/01-agent-disclosure.png` (2640x1696, 353871 bytes, sha256 `87ddac5eca303755`)
- `/private/tmp/max-reader-verify/runs/final-pi/evidence/agent-summary-chat/02-agent-enabled.png` (2640x1696, 346072 bytes, sha256 `19770a439df30668`)
- `/private/tmp/max-reader-verify/runs/final-pi/evidence/agent-summary-chat/03-summary.png` (2640x1696, 379191 bytes, sha256 `7d75fa3dd3a6801d`)
- `/private/tmp/max-reader-verify/runs/final-pi/evidence/agent-summary-chat/04-citation-open.png` (2640x1696, 479766 bytes, sha256 `c91ed55f4fdc662b`)
- `/private/tmp/max-reader-verify/runs/final-pi/evidence/agent-summary-chat/05-agent-chat.png` (2640x1696, 475977 bytes, sha256 `4a78a030834fda78`)
- `/private/tmp/max-reader-verify/runs/final-pi/evidence/agent-summary-chat/06-running.png` (2640x1696, 356247 bytes, sha256 `517761e617d34da7`)
- `/private/tmp/max-reader-verify/runs/final-pi/evidence/agent-summary-chat/07-cancelled.png` (2640x1696, 356247 bytes, sha256 `517761e617d34da7`)
- `/private/tmp/max-reader-verify/runs/final-pi/evidence/agent-summary-chat/08-agent-switch.png` (2640x1696, 372432 bytes, sha256 `b9ad7f7f3828db79`)
- `/private/tmp/max-reader-verify/runs/final-pi/evidence/agent-summary-chat/09-restart-running.png` (2640x1696, 337470 bytes, sha256 `c3c359aa0c0b49db`)

