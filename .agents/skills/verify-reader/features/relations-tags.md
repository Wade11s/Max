# Relations and Agent Tags

Pi proposes evidence-backed connections between an unread item and prior reading, and can create, assign, and merge Tags through the same structured answer. Relations stay directed and version-scoped. Pin prioritizes, Dismiss remembers the exact pair, and a later version can suggest again. Agent Tag operations carry Agent provenance and the task id; a delete operation is only a proposal until the user confirms it.

## Sub-features

- `relation-discover` runs `discover_relations` through Pi with the target model and a bounded candidate set.
- `relation-evidence` shows a Chinese rationale and exact quotes from both sides.
- `relation-suggestion` renders Suggested with Pin and Dismiss.
- `relation-dismiss` hides the pair and records the exact directed version pair.
- `relation-later-version` lets a new version suggest the same connection again.
- `relation-counts` separates pinned and suggested counts on cards, and every reading command answers with the current counts.
- `relation-no-readable-neighbor` settles a task with no relation when the only tagged neighbor has no extracted text.
- `recommendation-separation` keeps Agent recommendations out of Continue Reading and Shortlist.
- `agent-tag-create-merge` applies Agent create, assign, and merge operations with provenance, and the chip renders the Tag name as soon as the task settles.
- `agent-tag-merge-undo` shows the Agent merge in the audit list and reverses it.
- `agent-tag-delete-proposal` records a proposal and deletes only after user confirmation.
- `relation-merge-perf` seeds 1,000 Tag assignments and measures five merge and undo pairs.
- `detail-relation-overflow` keeps a related list past the fourth row reachable through the View all control.

## How to get to it (user POV)

- Capture a prior item and a new item that share a topic or Tag.
- Select the new item. In the Agent panel choose `Find connections`.
- Read Related in the detail panel or Reader. Open a quoted citation.
- Choose `Pin` or `Dismiss` on a suggested relation.
- Open Library, choose `Manage tags`, and inspect Merge history, Undo, and Agent delete proposals.
- Open Today and read the separate `Agent recommendations` section.

## Driving it with reader_verify.py

Add `--agent fx` to the drive to select `fx` in `Agent settings` for Relations before the first Discover. The same controls then run the relation task through ACP v1; the task must record `agentId: fx`, the target provider and model, and the same explained relations.

Preconditions:

- A fresh run from the baseline in [the map index](./README.md).
- `doctor` returns `ok: true` and `content_items = 0`.
- `MAX_READER_AGENT_MODEL=magpie/dgx-spark/Inkling-2-Mini` is pinned by `launch`.
- Pi 1.8.0 is on `PATH` with provider credentials.

- **Run the mapped journey.** `python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature relations-tags --timeout 900`. Exit `0` with eight screenshots.
- **Fixtures.** The driver captures `paper.html`, `report.html`, and `blog.html`. It assigns `local first` to all three, `localfirst` to the paper, and `misc` to the blog through the public Tag IPC. The near-duplicate and generic tags give the Agent a merge and a delete-proposal path without scripting its answer.
- **First task.** It confirms `Today` has no recommendations before any relation task, clicks `[data-action='agent-relations']`, and waits for the task to settle. The task must record `provider: magpie`, `model: dgx-spark/Inkling-2-Mini`, the same runtime values, and total time under 240 seconds.
- **Evidence.** `ReadingService.ListRelations` must return at least one Agent relation with the task id and Suggested status. Both `fromQuotes` and `toQuotes` must resolve to the exact source slice, the rationale must contain Han characters, and `[data-citation-quote]` must match the opened `mark[data-cited-quote='true']`.
- **Pin.** Clicking `[data-action='detail-relation-pin']` changes the rendered status to Pinned and `ReaderService.GetItem.relationPinned` becomes at least one.
- **Counts after a command.** `ReadingService.RecordProgress`, `FinishReading`, and `ReopenItem` must each answer with the same pinned and suggested counts, so a card badge never waits for the next list reload.
- **Agent Tag name.** Right after the task settles, `[data-tag-id] [data-tag-resolved]` is `true` for every chip. A raw Tag id never renders.
- **Later version.** `ReadingService.SeedLaterVersion` creates one real version through the store, then a second relation task must succeed and return a new Suggested relation.
- **Dismiss.** Clicking `[data-action='detail-relation-dismiss']` removes that relation from the list and raises `relation_dismissals` for the exact pair.
- **Tag audit.** Library `Manage tags` shows `agent` in Merge history (case-insensitive). Undo must set `undoneAtMs`, and repeating a fresh merge returns `changed: false` with the same merge id.
- **Delete proposal.** `ReadingService.ListTagDeleteProposals(false)` must hold at least one Agent proposal before confirmation. The Tag Manager shows `[data-action='confirm-tag-delete']`; confirming resolves every open proposal for that Tag, removes the Tag, leaves content count unchanged, and writes an Agent delete audit row.
- **Recommendations.** After the tasks, `Today.recommendations` holds at least one item and renders one `[data-action='dismiss-recommendation']` per entry. Dismissing one removes only that recommendation.
- **No readable neighbor.** The driver captures `/restricted` and `/solo.html`, assigns both an `unreadable only` Tag, and runs Find connections on the solo item. The only neighbor has no extracted text, so the task must settle `succeeded`, write no relation, and record no provider failure. Later-version checks require a new task id and a suggested relation created by that task, not a leftover suggestion.
- **Performance.** `drive --feature relations-tags-perf --timeout 900` seeds 1,000 assignments through `SeedWorkflowData`, then measures five merge and undo pairs. Fail if the median exceeds 2 seconds, any sample errors, or `tag_assignments` changes after undo. Repeating the merge is idempotent.

## Gotchas

- The relation task can take 90 seconds. Wait for `AgentService.State.active` to become null; do not click twice.
- The model chooses which candidate to relate and which Tag to merge. Assert evidence and provenance, never fixed prose.
- Both proposals from two tasks can name the same Tag. Confirming one must resolve all open proposals for that Tag.
- The Tag Manager list is newest first. A specific Undo needs the merge id, not the first button.
- `SeedLaterVersion` exists only in the e2e build. It creates a real `content_versions` row and blocks; it is not a user path.
- A relation created before a new version stays bound to the old version. Open its citations before adding a version.
- The 240 second budget applies per relation task; a task that exceeds it must fail and write no artifact.
