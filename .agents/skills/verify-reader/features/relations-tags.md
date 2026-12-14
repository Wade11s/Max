# Relations and Agent Tags

Find connections runs one discovery task that can store directed, evidence-backed relations, reading recommendations, and Agent Tag operations in a single transaction. Relations stay version-scoped with exact quotes on both sides. Pin prioritizes and Dismiss remembers the exact directed pair, so a later version can suggest again. Agent Tag operations carry the task id as provenance. A delete operation is only a proposal until the user confirms it.

## Sub-features

- `relation-discover` runs discovery through the selected Agent and stores its artifacts atomically.
- `relation-evidence` resolves exact quotes from both endpoints against their normalized blobs.
- `relation-suggestion` renders Suggested with Pin and Dismiss controls. Pin is idempotent. Dismiss is idempotent with history.
- `relation-later-version` lets a new version suggest the same connection again because dismissal binds the old version pair.
- `recommendation-separation` keeps Agent recommendations out of Continue Reading and Shortlist. Today surfaces and skips dismissed ones.
- `agent-tag-create-merge` applies Agent create, assign, and merge operations with task provenance.
- `agent-tag-merge-undo` reverses a merge. A later merge supersedes an earlier one and its undo is refused.
- `agent-tag-delete-proposal` records a proposal and deletes only the tag layer after user confirmation. Content is preserved.
- `relation-fail-closed` rejects malformed recommendations and Tag operations before writing, and rolls back the whole completion when one artifact fails.
- `relation-merge-perf` has no current driver. The MyGo 1,000-assignment merge timing gate is gone. Tag tests cover merge semantics at small scale. `perf_packaged.py` measures launch and the long-library page, not merges.

## How to get to it (user POV)

- Capture two items that share a topic or Tag.
- Select an item, open Details or the Agent view, and choose Find connections (`find-connections-button`).
- Read the Related list. Open a quoted citation to paint its range. Choose Pin or Dismiss on a suggested relation.
- Open Today to read the separate Agent recommendations. Dismiss a recommendation there.
- Open the Tags panel in Library to manage tags, review merge history, undo a merge, and confirm or reject an Agent delete proposal together with its reason.

## Driving it

Preconditions:

- Headless and macOS suites run through `tools/verify/run_nsh_tests.sh`.
- Live drivers need a packaged app, the corpus cache for `packaged_agent_live.py`, and a signed-in `pi` or `fx`.

- **Headless relations and tags.** Run `tools/verify/run_nsh_tests.sh --only tags-relations`. Journeys in `nsh/App.tags-relations.test.tsx`: Tags create-and-assign, duplicate assign, rename, remove, merge and confirmed delete. Relations suggest from Details, then pin one and dismiss another. Relation citation activation highlights exactly its stored quote. A completed discovery task suggestion appears with exact citation activation and no duplicate on replay. An Agent delete proposal shows its reason and confirming it deletes only the tag.
- **Real host relations and tags.** Run `tools/verify/run_nsh_tests.sh --target macos --only tags-relations`. The four journeys in `nsh/.macos/App.tags-relations.macos.test.tsx` repeat create-and-assign through confirmed delete, suggest then pin and dismiss, exact citation activation, and the Agent delete proposal on the native host.
- **Atomic completion and replay, core.** Run `tools/verify/run_nsh_tests.sh --only agent-tasks`. `relation completion stores recommendations and tag operations in one transaction and replays without duplicates`, `a failed recommendation or tag operation rolls back the whole completion`, and `relation completion rejects malformed recommendations and tag operations before writing` in `nsh/src/core/agent-tasks.test.tsx` pin the transaction rules.
- **Relation and tag rules, core.** Run `tools/verify/run_nsh_tests.sh --only relations` and `--only tags`. Directedness, self-relation rejection, wrong-version rejection, pin and dismiss idempotence, merge move and undo, superseded merge refusal, and confirmed-delete-only removal live in `nsh/src/core/relations.test.tsx` and `nsh/src/core/tags.test.tsx`.
- **Live Find connections, packaged.** Run `python3 tools/verify/packaged_agent_live.py --app "<path to Max Reader.app>" --agent pi`. It seeds two short corpus articles through ReaderService, launches the packaged clone, acknowledges disclosure, clicks `find-connections-button`, and records the real task and relation state in its JSON report. `--agent fx` runs the same controls through fx. `--mode cancel` covers Chat cancel instead. See [Agent Summary and Chat](./agent-summary-chat.md).
- **Live discovery parity.** Run `tools/verify/agent_discovery_live.sh pi` and `tools/verify/agent_discovery_live.sh fx`. Both package `nsh/Agent.live-entry.tsx`, seed the same two fixture articles, and write `live-result.json` in the run data directory. Require a succeeded task with stored relation, recommendation, and Agent Tag artifacts on both. Recorded runs live in `docs/pstack/nsh-migration/evidence/agent-discovery-live.md`.

## Gotchas

- The model chooses the candidates, quotes, and Tag operations. Assert evidence, provenance, directedness, and version binding. Never assert fixed prose.
- Replay must be a no-op. The same task id applied twice writes nothing twice, including proposals created through aliases.
- Confirming a delete proposal resolves every open proposal for that Tag and removes only the tag layer. Items, versions, and blocks stay.
- Merge undo restores assignments without resurrecting superseded merges. Repeating a merge is idempotent.
- A relation created before a new version stays bound to the old version. Open its citations before adding a version.
- Live discovery can fail validation on a real model answer. Record the task error and the store state. Do not weaken the validator or re-run until it passes and call that proof.
