# relations-tags verification

- Run: `final-rel-fx2`
- Feature: `relations-tags`
- Command: `python3 tools/verify/reader_verify.py drive --run-dir /private/tmp/max-reader-verify/runs/final-rel-fx2 --feature relations-tags --agent fx`
- App: `/Users/hwj/Desktop/SI/Max/.worktrees/pr-09-package/build/package/darwin-arm64/Max Reader.app/Contents/MacOS/Max Reader` (`25811322bcb01680...`)
- Git head: `71d18e1053bec79669acbf277f55810b685070e1`
- Data directory: `/private/tmp/max-reader-verify/runs/final-rel-fx2/data`
- Fixtures: `http://127.0.0.1:55895`
- Seconds: 176.815
- Overall: PASS

## Checks

- PASS Today starts without Agent recommendations
- PASS the fx executable is on PATH
- PASS the visible Agent settings select fx for Relations
- PASS the first relation task succeeds
- PASS the relation task runs through fx
- PASS the relation task selects the exact target model
- PASS the relation task stays inside 240 seconds
- PASS the Agent committed at least one relation
- PASS the relation carries Agent provenance and the task id
- PASS a new relation stays visible as Suggested
- PASS both relation sides cite exact source passages
- PASS no answer envelope enters the relation rationale
- PASS fx bootstrap notices never enter a relation
- PASS Related labels the Agent suggestion
- PASS the relation citation opens its exact source slice
- PASS Pin prioritizes the relation
- PASS the card count reports a pinned relation
- PASS a reading command returns the current relation counts
- PASS a finished item keeps its relation counts
- PASS a reopened item keeps its relation counts
- PASS every assigned Tag renders its name, never its id
- PASS Agent output created and merged a Tag
- PASS Agent Tag assignment is auditable
- PASS Agent Tag deletion is only a proposal
- PASS a new readable version exists before the later-version task
- PASS the later-version task is new and succeeds
- PASS a later version can suggest a relation again
- PASS Dismiss remembers the exact directed version pair
- PASS merge history shows Agent provenance
- PASS the Agent merge can be undone from the audit list
- PASS repeating an identical merge changes nothing
- PASS the user-confirmed deletion resolves the proposal
- PASS the confirmed tag is gone
- PASS deleting a Tag never deletes content
- PASS the confirmed deletion is audited with Agent provenance
- PASS relation tasks created ReadingRecommendations
- PASS Today renders recommendations separately with a Dismiss control
- PASS the unreadable neighbor failed extraction
- PASS the isolated source is readable
- PASS a relation task with no readable neighbor succeeds
- PASS a task with no readable neighbor writes no relation
- PASS SQLite stores the relations
- PASS SQLite stores evidence for both sides
- PASS every relation sample stays inside 240 seconds
- PASS fixture server port is closed after drive

## Side effects

| Fact | Value |
| --- | --- |
| `content_items` rows | 5 |
| `content_versions` rows | 6 |
| `notes` rows | 0 |
| `note_links` rows | 0 |
| `passages` rows | 0 |
| `highlights` rows | 0 |
| `saved_views` rows | 0 |
| `today_overrides` rows | 0 |
| `reading_events` rows | 4 |
| `tags` rows | 7 |
| `tag_assignments` rows | 9 |
| `tag_aliases` rows | 0 |
| `tag_merges` rows | 2 |
| `tag_audit` rows | 23 |
| `tag_delete_proposals` rows | 2 |
| `relations` rows | 4 |
| `relation_citations` rows | 12 |
| `relation_dismissals` rows | 1 |
| `reading_recommendations` rows | 3 |
| `agent_tasks` rows | 3 |
| `agent_task_inputs` rows | 0 |
| `chat_messages` rows | 0 |
| `chat_citations` rows | 0 |
| `summaries` rows | 0 |
| `summary_claims` rows | 0 |
| `summary_citations` rows | 0 |
| `today_overrides` hidden | 0 |
| `review.stale_days` | None |

## Screenshots

- `/private/tmp/max-reader-verify/runs/final-rel-fx2/evidence/relations-tags/01-relation-suggested.png` (2640x1696, 467062 bytes, sha256 `1f447134abcce70d`)
- `/private/tmp/max-reader-verify/runs/final-rel-fx2/evidence/relations-tags/02-relation-citation.png` (2640x1696, 673902 bytes, sha256 `597e8f8a9efe4497`)
- `/private/tmp/max-reader-verify/runs/final-rel-fx2/evidence/relations-tags/03-relation-pinned.png` (2640x1696, 439192 bytes, sha256 `de4b8f464ab4fe25`)
- `/private/tmp/max-reader-verify/runs/final-rel-fx2/evidence/relations-tags/04-relation-later-version.png` (2640x1696, 434793 bytes, sha256 `219ef94067a352e5`)
- `/private/tmp/max-reader-verify/runs/final-rel-fx2/evidence/relations-tags/05-relation-dismissed.png` (2640x1696, 418077 bytes, sha256 `1444e52d8baec64d`)
- `/private/tmp/max-reader-verify/runs/final-rel-fx2/evidence/relations-tags/06-tag-merge-audit.png` (2640x1696, 487831 bytes, sha256 `e92d607a6faf2740`)
- `/private/tmp/max-reader-verify/runs/final-rel-fx2/evidence/relations-tags/07-tag-delete-proposal.png` (2640x1696, 473996 bytes, sha256 `28530e2dbcae60f6`)
- `/private/tmp/max-reader-verify/runs/final-rel-fx2/evidence/relations-tags/08-today-recommendations.png` (2640x1696, 555799 bytes, sha256 `bcf9c8cbf772daa0`)
- `/private/tmp/max-reader-verify/runs/final-rel-fx2/evidence/relations-tags/09-relation-no-candidates.png` (2640x1696, 422592 bytes, sha256 `474ea4417e4d68b2`)

