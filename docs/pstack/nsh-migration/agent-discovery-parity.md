# Agent discovery parity: recommendations and Agent Tag operations

Goal. Restore the legacy Find connections output contract in the NSH app. One
discovery completion stores relations, reading recommendations, and Agent Tag
operations (create, assign, merge, delete-proposal) atomically, and the user
confirms delete proposals from TagsPanel. Legacy behavior was read from
`internal/agent/relations.go`, `internal/agent/prompt.go`,
`internal/store/relation_tasks.go`, `internal/store/agent_tags.go`, and
`internal/domain/tags.go` in the legacy checkout. Those files stay
specifications only. Nothing in this unit calls a live provider.

## Data shape first

`CompleteRelationsTaskInput` (`nsh/src/core/types.ts`) gains two optional
fields. Callers that pass only `proposals` keep working unchanged.

```ts
export type RelationRecommendationInput = {
  targetId: string;
  reason: string;
};

export type AgentTagOperation =
  | { kind: "create"; name: string; reason: string }
  | { kind: "assign"; name: string; resourceId: string; reason: string }
  | { kind: "merge"; source: string; target: string; reason: string }
  | { kind: "delete-proposal"; name: string; reason: string };

export type CompleteRelationsTaskInput = {
  taskId: string;
  proposals: RelationProposalInput[];
  recommendations?: RelationRecommendationInput[];
  tagOperations?: AgentTagOperation[];
};
```

Raw JSON `op` values (`create`, `assign`, `merge`, `delete`) parse at the
agent boundary (`nsh/src/agent/output.ts`) into this `kind` union. The
parser normalizes tag names, allows at most 4 recommendations and 8 Tag
operations, caps recommendation and Tag operation reasons at 300 runes,
requires recommendation targets to be candidates with no repeats, requires
assign resources to be prompt tag targets, rejects duplicate merges and
self-merges, and rejects unknown fields and cross-kind fields. A field that
belongs to another kind is an unknown field for this kind.

The outcome gains the stored artifacts beside the task and relations.

```ts
export type TagOperationOutcome = {
  kind: AgentTagOperation["kind"];
  changed: boolean;
  tag?: Tag;
  assignment?: TagAssignment;
  merge?: TagMerge;
  proposal?: TagDeleteProposalRecord;
};

export type CompleteRelationsTaskOutcome = {
  task: AgentTask;
  relations: Relation[];
  recommendations: ReadingRecommendationRecord[];
  tagOperations: TagOperationOutcome[];
};
```

Two new service and API operations complete the contract.

```ts
listTagDeleteProposals({ openOnly?: boolean }): Promise<TagDeleteProposalRecord[]>
confirmTagDeleteProposal({ proposalId: string }): Promise<Tag>
```

`listTagDeleteProposals` is bounded at 200 rows, newest first, and defaults
to open proposals only. `confirmTagDeleteProposal` is the only path that
executes a stored proposal. It deletes only the Tag row, its assignments,
and its aliases, writes the delete audit row, resolves every open proposal
for that Tag, and preserves the items those assignments pointed at.

## Shape A. One generation transaction plus a kind union (chosen)

`completeRelationsTask` becomes one serialized unit of work.

1. Shape-check every proposal, recommendation, and Tag operation before any
   write. Unknown operations, malformed names, reasons over 300 runes,
   duplicate recommendation targets, and unknown fields fail here.
2. Prepare citation evidence against the current state (blob reads, quote
   range checks). Dismissed relation keys are skipped and already stored
   relations are returned by key, matching the existing completion rules.
3. Take one timestamp, then run one `GenerationStore.transact`. Inside the
   draft the method re-runs every state guard and applies, in order, the
   relations, the recommendations, the Tag operations in array order, and
   the task terminal state. Tag operations read the draft, so a merge sees
   tags, assignments, and merges created by earlier operations in the same
   completion. A throw anywhere discards the whole draft. No relation,
   recommendation, Tag, assignment, merge, proposal, audit row, or task
   state persists.
4. A succeeded replay returns stored artifacts reconstructed from state
   (relations by key and task, recommendations by task, Tag outcomes by
   operation task and Tag identity, and merges by stored endpoint names)
   without writing or duplicating anything. An artifact a later lifecycle
   step removed is omitted; replay never substitutes another Task's row.

Shared draft helpers (`applyCreateTagToDraft`, `applyAssignTagToDraft`,
`applyTagMergeToDraft`, `applyDeleteTagToDraft`) hold the bodies the public
`createTag`, `assignTag`, `mergeTags`, and `deleteTag` methods already used.
The public methods keep their pre-transaction fast paths and call the same
helpers inside their transactions. The completion never calls an
enqueueing public method.

## Shape B. Chain the existing public methods (rejected)

Completion could call `suggestRelation` per proposal, then `createTag`,
`assignTag`, and `mergeTags` per operation, then mark the task succeeded.
Each call commits its own generation. Any later failure, such as a
recommendation whose target was archived after the prompt was packed or a
merge whose source was merged by a concurrent edit, leaves partial writes
behind with the task still running. A retry then replays into a mixed
state. Legacy `CompleteRelationTask` is one store write for exactly this
reason. Shape B is rejected.

## Behavior notes

- Recommendations target only prompt candidates (parser) and, at service
  time, an existing unread, unarchived item that is not the task source.
  The row is `suggested` with the task id as provenance, so Today picks it
  up with no schema change.
- Create and assign record Agent provenance. Created Tags carry
  `origin: "agent"`. Assignments carry `origin: "agent"`, the operation
  reason, and the completing task id. Create and assign audits use the
  Agent origin. Existing Tags and assignments are idempotent no-ops.
- Merge is immediate, reversible, and idempotent. It uses the same draft
  body as the public merge, including superseding earlier merges and the
  alias rewrite. Repeating a merge that already happened returns the prior
  merge with `changed: false`, and `undoTagMerge` reverses an Agent merge
  the same way it reverses a human one. A real merge resolves every open
  delete proposal for both the source and the target, because confirming
  either one is no longer valid. Undo does not reopen them.
- Delete never deletes. The operation stores one proposal per (task, Tag)
  for an existing unmerged Tag. Confirmation is a separate user action.
  The confirmation audit mirrors the legacy store and records the Agent
  origin with the pre-delete assignment count. A direct human delete
  resolves that Tag's open proposals the same way, and confirmation
  resolves every open proposal for the Tag. Undo never reopens one. A new
  proposal is rejected when the Tag is merged or is the target of a merge,
  so an unconfirmable proposal is never stored.
- A proposal row keeps the Tag name captured when it was written, so replay
  can find it after the Tag row is gone. TagsPanel renders the current name
  from its loaded Tag collection when that Tag still exists, so a rename
  never leaves a stale label in the proposal block.
- The Find connections idempotency key in the shell now includes the tag
  targets (resource, title, tag names) beside candidates and versions, so
  changed tag context starts a new task instead of replaying the old one.
- A successful Find connections reloads Relations, Tags and open delete
  proposals, and Today when that view has been visited.
- Replay never attributes another task's or manual row to the replayed
  task. Create rejects tags created after completion or owned by another
  task. Assign matches only rows carrying the replayed task id, resource,
  and resolved Tag id. Merge carries the originating task id and matches
  by task id plus stored names or resolved aliases. Delete-proposal
  matches by task id plus stored name or resolved alias, even after
  confirmation removed the Tag. Confirming a renamed Tag's proposal uses
  the deleted Tag's current name in the status line.

## Shell dependency seam

`Shell` takes an optional `runAgentTask` prop that defaults to the reader
core API. The headless journey mounts `App.discovery-entry.tsx`, a dedicated
test entry with a deterministic fake runner wired through that prop. The
fake reads the prompt context (tag targets, candidate, and blocks) and
completes a real task through the core API. The journey presses Find
connections, asserts the prompt-derived relation rationale, delete
proposal, and reason, proves a same-context press reuses one task, proves a
renamed Tag starts a new task, and switches items to prove the panels reload
from the store. No provider is called and no global test setter exists.

## Motion inventory (TagsPanel delete proposals)

Changed surface. `TagsPanel` gains one bordered block listing open delete
proposals with the Tag name, the Agent reason, and a danger Confirm delete
button. No new animation tool is introduced. The lines below name each
state change, its tool, and its token.

| State change | Tool | Tokens |
| --- | --- | --- |
| Proposal block appears after tags load | Existing instant swap (`If` block shows, as the rename, merge, and delete editors do) | None. No entrance animation on any TagsPanel block, so reduced motion needs no special case. |
| Confirm button hover, press, focus, disabled | Existing `ui/Button` variant `danger` | `transition-colors duration-100 ease-out`, `motion-reduce:transition-none`, hover and danger tint tokens, `active:opacity-90`, `disabled:opacity-50`, focus ring tokens. |
| Proposal and Tag rows disappear after confirmation | Existing instant swap on reload (`loadTags` after the confirmed delete) | None. Matches how the direct Delete flow removes its row today. |
| Busy state while confirming | Existing `tagsBusy` signal disables the button and the panel error line reports failures | Button disabled token above. No spinner is added, matching the other Tag actions. |

The macOS tags-relations run screenshots the proposal block in the running
app. The headless run presses the same labeled button and waits for the
confirmed state text.

## Verification

- Parser tests cover the full valid envelope and every malformed class.
- Service tests cover atomic rollback on a late recommendation and Tag
  operation failure, replay idempotence, unread and archived guards, and
  create, assign, merge, and undo provenance. They also cover proposal
  creation preserving the proposed Tag's existing assignment, merge and
  direct-delete proposal resolution, undo not reopening a proposal,
  rename-insensitive replay, replay after confirmation, two same-timestamp
  assignments on one resource, and merge replay after the source Tag was
  deleted.
- Delete tests cover proposal creation without deletion, confirmation
  deleting only the Tag layer, content preservation, and resolution.
- UI tests cover the proposal block, its confirmation action, a renamed
  Tag's current name in the block, and a deterministic Find connections
  journey that checks prompt-driven artifacts and panel reloads headless.
  The real macOS journey reopens the generation store after confirmation
  and checks the deleted Tag, the removed assignment, the resolved
  proposal, and the preserved item content.
- `tools/verify/packaged_agent_live.py` reports stored recommendations,
  Tags, assignments, merges, and proposals so the later live unit can
  inspect them. This unit does not run live providers.

## Evidence recorded for this unit

Fix round at `5d49e5c` plus the landed worktree commits `6717615`,
`ef0d932`, and `8cb5837`.

- `cd nsh && nsh check` passed. `cd nsh && nsh build` passed (built
  `App.tsx`, 4.2 MB js, 10.4 MB bytecode).
- Headless, through `tools/verify/run_nsh_tests.sh --only <pattern>`:
  - `core`: 14 files passed, 0 failed (run dir
    `.scratch/nsh-migration/runs/nsh-tests/20261214T080210Z-headless`).
    `agent-tasks` ran 18 tests, 18 passed, including the five new lifecycle
    and replay tests. `api-tag-proposals` 1 passed.
  - `agent`: 9 files passed, 0 failed (run dir
    `.scratch/nsh-migration/runs/nsh-tests/20261214T080232Z-headless`).
    Includes `output`, `prompts`, `runner`, `api-runner`, and
    `agent-tasks`.
  - `tags-relations`: `App.tags-relations.test.tsx` 6 tests passed, 0
    failed (run dir
    `.scratch/nsh-migration/runs/nsh-tests/20261214T080122Z-headless`).
  - `discovery`: `App.discovery.test.tsx` 1 test passed, 0 failed (run dir
    `.scratch/nsh-migration/runs/nsh-tests/20261214T080105Z-headless`). It
    proves same-context task reuse, a new task after the Tag rename, the
    prompt-derived rationale and proposal reason, and reloads after an item
    switch.
- Real macOS host, through
  `tools/verify/run_nsh_tests.sh --target macos --only tags-relations`:
  1 file passed, 0 failed, 4 tests (run dir
  `.scratch/nsh-migration/runs/nsh-tests/20261214T080317Z-macos`). After
  confirmation the journey reopened the generation store and asserted the
  Tag row and its assignment were gone, the proposal was resolved, and the
  main item still had its title and blocks. Screenshots:
  `.scratch/nsh-migration/logs/tags-relations-macos-proposal-before.png`
  (proposal block with reason and Confirm delete in the running app) and
  `.scratch/nsh-migration/logs/tags-relations-macos-proposal.png` (after
  confirmation). The before screenshot was inspected visually. Motion
  inventory verification on that screenshot: the proposal block uses the
  existing instant-swap pattern with the bordered panel styling of the
  adjacent Tag editors, and the Confirm delete button uses the existing
  danger `ui/Button` variant with its 100ms ease-out color transition and
  reduced-motion disable. No new animation was introduced.
- `packaged_agent_live.py` compiles (`python3 -m py_compile`) and its
  `store_report` was exercised against a fabricated store, returning
  recommendation rows, Tags, assignments, merges, and proposals including
  a resolved proposal row. No live provider was called in this unit.
