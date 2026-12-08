# relations-tags verification

- Run: `final-rel-pi`
- Feature: `relations-tags`
- Command: `python3 tools/verify/reader_verify.py drive --run-dir /private/tmp/max-reader-verify/runs/final-rel-pi --feature relations-tags --agent pi`
- App: `/Users/hwj/Desktop/SI/Max/.worktrees/pr-09-package/build/package/darwin-arm64/Max Reader.app/Contents/MacOS/Max Reader` (`25811322bcb01680...`)
- Git head: `df7e8dca5b1f43cd774e1405104c5e086a38ddfa`
- Data directory: `/private/tmp/max-reader-verify/runs/final-rel-pi/data`
- Fixtures: `http://127.0.0.1:54482`
- Seconds: 80.939
- Overall: PASS

## Checks

- PASS Today starts without Agent recommendations
- PASS the first relation task succeeds
- PASS the relation task runs through pi
- PASS the relation task selects the exact target model
- PASS the relation task stays inside 240 seconds
- PASS the Agent committed at least one relation
- PASS the relation carries Agent provenance and the task id
- PASS a new relation stays visible as Suggested
- PASS both relation sides cite exact source passages
- PASS no answer envelope enters the relation rationale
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
| `tag_aliases` rows | 1 |
| `tag_merges` rows | 3 |
| `tag_audit` rows | 24 |
| `tag_delete_proposals` rows | 2 |
| `relations` rows | 4 |
| `relation_citations` rows | 12 |
| `relation_dismissals` rows | 1 |
| `reading_recommendations` rows | 2 |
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

- `/private/tmp/max-reader-verify/runs/final-rel-pi/evidence/relations-tags/01-relation-suggested.png` (2640x1696, 448264 bytes, sha256 `ad2b7e055af20a38`)
- `/private/tmp/max-reader-verify/runs/final-rel-pi/evidence/relations-tags/02-relation-citation.png` (2640x1696, 622778 bytes, sha256 `a429a9b995622e6a`)
- `/private/tmp/max-reader-verify/runs/final-rel-pi/evidence/relations-tags/03-relation-pinned.png` (2640x1696, 393841 bytes, sha256 `bb16c5e743a8af64`)
- `/private/tmp/max-reader-verify/runs/final-rel-pi/evidence/relations-tags/04-relation-later-version.png` (2640x1696, 389888 bytes, sha256 `23185d3bf357d4be`)
- `/private/tmp/max-reader-verify/runs/final-rel-pi/evidence/relations-tags/05-relation-dismissed.png` (2640x1696, 375123 bytes, sha256 `08315dbb29c389aa`)
- `/private/tmp/max-reader-verify/runs/final-rel-pi/evidence/relations-tags/06-tag-merge-audit.png` (2640x1696, 460475 bytes, sha256 `e9861f712cbbc267`)
- `/private/tmp/max-reader-verify/runs/final-rel-pi/evidence/relations-tags/07-tag-delete-proposal.png` (2640x1696, 463342 bytes, sha256 `feadb7c14bcfb507`)
- `/private/tmp/max-reader-verify/runs/final-rel-pi/evidence/relations-tags/08-today-recommendations.png` (2640x1696, 492056 bytes, sha256 `932a4b50c0aff044`)
- `/private/tmp/max-reader-verify/runs/final-rel-pi/evidence/relations-tags/09-relation-no-candidates.png` (2640x1696, 428949 bytes, sha256 `79cf87c13d495a44`)

