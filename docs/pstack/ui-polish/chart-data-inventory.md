# Chart data inventory

Source: `internal/store/schema.go` at 88ca9e2 (schema version 4). Every candidate below reads existing tables only. No column or table is added.

Times are `*_ms` epoch milliseconds. Days are bucketed at UTC midnight (`domain.DayStart`, `domain.WeekStart`), the same boundary Review and Timeline use, so a chart never disagrees with the Today weekly strip. For Asia/Shanghai that boundary is 08:00 local. Moving it to local midnight would change existing views and is left for the operator. "First launch" means an empty data directory after migrations.

| # | Question it answers | Source table and columns | Calculation | First launch |
| --- | --- | --- | --- | --- |
| 1 | How much did I read this week? | `reading_events` (`kind`, `at_ms`, `completion_kind`, `content_id`) | Per local day: count of `kind='finish'`, split by `completion_kind` `read` vs `skimmed`. A reopen followed by a second finish counts twice, because each is a real finish event. | 0 rows. Empty state. |
| 2 | How many items did I open each day? | `reading_events` (`kind='open'`, `at_ms`, `content_id`) | Per local day: `COUNT(DISTINCT content_id)` of opens, so re-opening one item ten times counts once. | 0 rows. |
| 3 | Is my backlog growing? | `content_items` (`acquired_at_ms`, `completed_at_ms`, `archived_at_ms`) | For each day D: items with `acquired_at_ms <= end(D)` and neither completed nor archived by `end(D)`. Uses current timestamps, so a reopened item counts as open only from its latest state. This is an approximation and is labelled as one. | 0 items. Line at 0, or empty state. |
| 4 | Am I saving faster than I finish? | `content_items.acquired_at_ms`; `reading_events` `kind='finish'` | Per ISO week: items acquired vs finish events. Two series, one accent (finished), one neutral (saved). | 0 and 0. |
| 5 | How old is what I have not read? | `content_items` (`reading_state`, `acquired_at_ms`, `archived_at_ms IS NULL`) | Buckets of `now - acquired_at_ms` for unread and reading items: `<1d`, `1-7d`, `7-30d`, `30-90d`, `>90d`. | 0 items. |
| 6 | What kinds of things do I save? | `content_items.content_type` | Count per `blog`, `x_post`, `tech_report`, `paper`. | 0 items. |
| 7 | What topics do I have? | `tag_assignments` join `tags` (`merged_into_tag_id IS NULL`), resource is a content item | Count per active tag, top N plus `other`. Merged tags fold into their target through the assignment rows already moved by merge. | 0 tags. |
| 8 | How connected is my library? | `relations` (`status`, `relation_type`) | Count per status `pinned` / `suggested` / `dismissed` and per type. | 0 relations. |
| 9 | Does the Agent work, and how long does it take? | `agent_tasks` (`kind`, `state`, `error_code`, `created_at_ms`, `started_at_ms`, `first_result_ms`, `updated_at_ms`) | Per kind: count per terminal `state`; median and p90 of `first_result_ms - started_at_ms` for succeeded tasks. `first_result_ms` is 0 when no result arrived, so those rows are excluded from latency. | 0 tasks. Hidden until the Agent is enabled. |

## Notes on the data

- `reading_events` is append-only and carries `kind IN ('open','progress','finish','reopen','archive','shortlist','plan','triage')`. Candidates 1 and 2 read it without any state reconstruction.
- `content_items.completion_kind` holds only the latest finish. History lives in `reading_events.completion_kind`, so read vs skimmed per day must come from events, not items.
- Candidate 3 has no event log for archive undo that is cheaper than replaying `reading_events` (`kind='archive'` with `archived` 0 or 1). A replay is exact. The item-timestamp version is cheaper and approximate. Decide in step 4 with a measurement.
- Candidates 6 to 9 are distributions, not time series. They answer "what" more than "how am I doing", which matters for the reading-decision criterion in the brief.

## Zero, few, many

- Zero: every candidate has a well-defined zero. Each needs an empty state that says what will appear and what produces it (for example: finish one item to start this chart).
- Few: 1 to 7 days of events after a first `corpus-acceptance` drive. Daily bars stay legible. Lines with two points are misleading, so time series under 7 days fall back to bars.
- Many: 365 days. Daily bars become 1px wide at a 360px chart width. Synthetic data (labelled synthetic) tests this case in the prototype only.
