# Relations discovery ("Find connections") evidence

Restores the legacy Find connections action for the native NSH app. One saved
item is connected to earlier reading by the configured provider. Every
proposal carries exact evidence quotes resolved to rune ranges on both sides.
Accepted proposals appear as suggested Relations with Agent/task provenance.

Scope note: this unit is relation-only. The legacy envelope also carried
`recommendations` and `tag_operations`. Both are removed from the relation
prompt and parser contract here. A relation answer that returns either one
fails with `invalid_output`. Tag behavior is unchanged elsewhere.

## Bootstrap in this fresh worktree

`nsh/vendor` and `.scratch/nsh-migration/logs` were missing, so `nsh check`
failed with missing vendor modules. Bootstrapped with the repo's own tool:

```
$ mkdir -p .scratch/nsh-migration/logs
$ python3 tools/migration/prepare_ts_vendors.py --bootstrap
added 26 packages in 5s
  nsh/vendor/readability.mjs  889.7kb
wrote 10 vendor files to .../pr-discovery/nsh/vendor
```

`nsh/vendor` is gitignored, so the bootstrap leaves no tracked changes.

## What changed

- `nsh/src/agent/prompts.ts`: relation prompt narrowed to
  `{"relations":[{"target","type","rationale","from_quotes","to_quotes"}]}`.
  Tag targets, recommendations, and tag operations are gone from the prompt.
  The untrusted-data framing and envelope rules stay.
  `MAX_RELATION_CANDIDATES` is now 8, matching the UI candidate bound.
- `nsh/src/agent/output.ts`: `parseRelationResult` plus a `discover_relations`
  branch in `parseResult`. Target must be a supplied candidate, type must be
  `related|extends|contradicts`, rationale must be non-empty and
  language-safe, 1 to 3 quotes per side, every quote resolving exactly once
  to a rune range, and no duplicate target+type. Any violation is
  `invalid_output` and writes no relation.
- `nsh/src/core/types.ts`, `nsh/src/core/service.ts`: `completeRelationsTask`
  turns proposals into suggested Relations through the existing
  `suggestRelation` validation with `origin: "agent"` and the task id.
  Replaying a succeeded completion returns the relations it already made.
  A duplicate existing relation is returned, not recreated. A dismissed
  pair is skipped. `MAX_RELATION_EVIDENCE_PER_SIDE` rose from 2 to 3 so the
  store accepts the parser's 1 to 3 quotes per side. The store validator
  imports the same constant, and `relations.test.tsx` now expects the
  3-per-side bound.
- `nsh/src/agent/runner.ts`: the `discover_relations` refusal is gone. The
  runner parses with the candidate blocks from the request context and
  completes through the service. Invalid output fails the task with
  `invalid_output`. Cancellation writes no relation.
- `nsh/src/api/reader-core.ts`: exports `completeRelationsTask` and the
  relation completion types.
- `nsh/src/shell.tsx`, `nsh/src/views/RelationsPanel.tsx`: a
  "Find connections" button (`find-connections-button`) in the Relations
  section of Details. It builds a bounded pack of up to 8 other readable
  items, at most 20 blocks per item, submits a `discover_relations` task
  through the existing runner with the configured relations agent, shows a
  busy state, and refreshes suggestions on success. Failure and
  cancellation show a plain error in the relations alert and write no
  relation. Every existing testID and accessible name is unchanged.

## Verification

```
$ cd nsh && nsh check
(pass, no output)

$ tools/verify/run_nsh_tests.sh
PASS App.agent.test.tsx
PASS App.tags-relations.test.tsx
PASS App.test.tsx
PASS src/agent/api-runner.test.tsx
PASS src/agent/fx.test.tsx
PASS src/agent/output.test.tsx
PASS src/agent/pi.test.tsx
PASS src/agent/prompts.test.tsx
PASS src/agent/runner.test.tsx
PASS src/core/agent-tasks.test.tsx
PASS src/core/api-agent.test.tsx
PASS src/core/api-reading-notes.test.tsx
PASS src/core/api-relations.test.tsx
PASS src/core/api-singleflight.test.tsx
PASS src/core/api-tags.test.tsx
PASS src/core/core.test.tsx
PASS src/core/corrections.test.tsx
PASS src/core/reading-notes.test.tsx
PASS src/core/relations.test.tsx
PASS src/core/saved-views.test.tsx
PASS src/core/service.test.tsx
PASS src/core/tags.test.tsx
files: 22 passed: 22 failed: 0

$ tools/verify/run_nsh_tests.sh --target macos
PASS .macos/App.macos.test.tsx
PASS .macos/App.saved-views.macos.test.tsx
PASS .macos/App.tags-relations.macos.test.tsx
PASS .macos/App.visual.macos.test.tsx
files: 4 passed: 4 failed: 0
```

Targeted runs used while developing, all passing at the end:
`--only agent/output`, `--only agent/prompts`, `--only agent/runner`,
`--only core/agent-tasks`, `--only core/relations`, `--only App.tags-relations`.

Tests added or updated:

- Parser units for a valid proposal with exact ranges, 3 quotes per side,
  unknown target, bad type, missing or blank rationale, non-Chinese
  rationale under `zh-Hans`, unresolvable quotes, duplicate target+type,
  repeated quote, too many quotes, unknown relation field, recommendations,
  tag operations, claims, and a missing envelope.
- Runner units for a valid run storing a suggested agent relation with
  both-side citations, invalid answers failing with `invalid_output` and no
  relation, and cancellation writing no relation.
- Service completion for stored agent provenance, replay without
  duplication, a second task converging on the existing relation, a
  dismissed pair being skipped, wrong-kind and bad-proposal rejection.
- Headless App journey in `App.tags-relations.test.tsx`: two items and a
  completed discovery task are seeded through the service, replay does not
  duplicate, the suggestion appears in the app, and activating its citation
  highlights exactly the stored quote range.

Defect found by the tests and fixed during this run: the first completion
implementation set a succeeded task's `resultResourceId` to the first
returned relation. For a duplicate-only completion that relation belongs to
an earlier task, and the store validator rejects a result pointer whose
relation task differs. Completion now records the first relation the task
itself created, or an empty pointer when it created none.

## Real provider attempt

Attempted twice with a temporary probe harness (removed before commit, not
part of the suite): two captures of the loopback fixture article, then a
real `AgentTaskRunner` Pi run (`magpie/dgx-spark/Inkling-2-Mini`) for
`discover_relations`. Both the headless and macOS test hosts refused to
spawn the agent process before any provider request:

```
LIVE_RELATIONS_OUTCOME {"state":"failed","errorCode":"spawn_failed","errorMessage":"cannot start the agent process","storedRelations":0}
```

No provider result was manufactured. A packaged-app live run remains the
way to prove the provider path end to end.

## Unverified gaps

- Real provider success is unverified. Spawn is capability-blocked in both
  test hosts above. The parser, runner, completion, and UI paths are proven
  with scripted adapters and seeded completions.
- No new macOS journey was added for discovery. It would need a completed
  discovery task in the unowned macOS seed store. The existing macOS
  relations journey still passes, and the headless journey covers the same
  UI path.
- Candidates come from the loaded library list in list order, skipping
  items with no readable blocks. Items beyond the loaded page are not in
  the pack.
- Crash injection between relation creation and task completion was not
  run. The duplicate-task completion test proves the retry convergence
  path that a crash would take.
