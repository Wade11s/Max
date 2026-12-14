# Pure TypeScript agent task API

> **Integration update:** the current tree now includes the Pi/fx runner, strict prompt/envelope handling, packaged live evidence, persistent disclosure/defaults, and the native Agent UI. Chat submission accepts `question` and stores its visible user turn in the same transaction; cancellation/restart retain that turn but no assistant artifact. Summary and Chat can be explicitly saved to Notes with legacy Markdown and revision task provenance. The offline converter now emits Agent collections and maps positive legacy `first_result_ms` to `startedAtMs + first_result_ms`. These changes supersede the earlier “no user turn,” “no provider or runner,” and “converter unchanged” notes below. Relation discovery remains unimplemented by the runner.
>
> `AgentRunRequest.idempotencyKey` is a caller-owned identity. Chat callers must include the trimmed question and selection coordinates in that key, as the shell and legacy app do. The task record does not store the question separately, so service-level equivalence cannot detect two different questions sharing a caller-supplied key.

Goal. The Agent task domain (typed task lifecycle, idempotent submission, streaming, cancellation, and restart interruption) runs in the pure TypeScript core (`nsh/src/core/service.ts`, behind `nsh/src/api/reader-core.ts`), so the slice builds on `ts-relations-api.md` and `data-contract.md` with no Rust or sidecar and no real provider wiring. Legacy behavior was read from `internal/domain/tasks.go` and `internal/store/chat.go` (plus `internal/domain/summary.go`, `internal/domain/agent.go`, `internal/store/tasks.go`, and `internal/store/summaries.go` for artifact shapes), which stay specifications only.

## Operations

```ts
submitTask({ kind, agentId, provider, modelId, language, idempotencyKey, contentId }): Promise<{ task: AgentTask; created: boolean }>
regenerateTask({ kind, agentId, provider, modelId, language, idempotencyKey, contentId }): Promise<{ task: AgentTask; created: boolean }>
startTask({ taskId }): Promise<AgentTask>
streamTaskText({ taskId, text }): Promise<AgentTask>
cancelTask({ taskId }): Promise<AgentTask>
failTask({ taskId, errorCode, errorMessage }): Promise<AgentTask>
completeSummaryTask({ taskId, claims, partial?, coverage? }): Promise<{ task: AgentTask; summary: Summary }>
completeChatTask({ taskId, content, citations? }): Promise<{ task: AgentTask; message: ChatMessage }>
getTask(taskId): Promise<AgentTask>
listTasks({ contentId?, kind?, state? }): Promise<AgentTask[]>
getSummary(resourceId): Promise<Summary>
listSummaries({ contentId }): Promise<Summary[]>
listChatMessages({ contentId }): Promise<ChatMessage[]>
reconcileTasks(): Promise<{ interrupted: AgentTask[] }>
```

Every write goes through one serialized `GenerationStore.transact` inside the service queue. A throw inside the transact discards the whole draft, so a failed completion writes no summary, claim, citation, message, or task transition. Idempotent no-ops (repeat equivalent submit, repeat stream delta, repeat reconcile) return the existing record without a transact, so the generation does not move. Errors are `CoreError` with codes `invalid`, `conflict`, `not_found`, and `store`. Agent types live in `nsh/src/core/types.ts` and are re-exported from `nsh/src/api/reader-core.ts`; `nsh/src/api/types.ts` (the TSX shell boundary) is unchanged in this unit.

## Data shape

`LibraryStateV1` gains six typed collections, mirroring the legacy tables and the flat relations pattern.

| Collection | Record | Notes |
| --- | --- | --- |
| `agentTasks` | `AgentTaskRecord` | `id` (`tk_`), `kind`, `state`, `agentId`, `provider`, `modelId`, `language`, `idempotencyKey`, `contentId`, `parentTaskId`, `resultResourceId`, `attempts`, `errorCode`, `errorMessage`, `createdAtMs`, `updatedAtMs`, `startedAtMs`, `firstResultAtMs`, `completedAtMs`. `parentTaskId` and `resultResourceId` are `""` when absent. |
| `summaries` | `SummaryRecord` | `resourceId` (`rs_`), `contentId`, `taskId`, `version`, `agentId`, `modelId`, `language`, `partial`, `coverage`, `createdAtMs`. |
| `summaryClaims` | `SummaryClaimRecord` | `summaryResourceId`, `ordinal`, `text`. |
| `summaryCitations` | `SummaryCitationRecord` | `summaryResourceId`, `claimOrdinal`, `ordinal`, plus the `CitationAnchor` fields. |
| `chatMessages` | `ChatMessageRecord` | `id` (`msg_`), `contentId`, `taskId`, `role` (`user` or `assistant`), `content`, `agentId`, `modelId`, `language`, `sequence`, `createdAtMs`. |
| `chatCitations` | `ChatCitationRecord` | `messageId`, `ordinal`, plus the `CitationAnchor` fields. |

Task kinds are `summarize`, `chat`, and `discover_relations`. Task states are `queued`, `running`, `succeeded`, `failed`, and `cancelled`. Stored citation rows reuse the flat `CitationAnchor` field shape (`versionId`, `blockId`, `quote`, `startRune`, `endRune`, `page`), as relation citations and passages already do. Service reads assemble `Summary` (record plus claims, each claim carrying its `CitationAnchor[]`) and `ChatMessage` (record plus `CitationAnchor[]`) views. `attempts` starts at 1 on every creation, as in the legacy `newTask`; regeneration lineage is the `parentTaskId` chain. The pre-existing `agentCitations` collection is unchanged.

## Behavior

- **Submit.** The request must name a valid kind, a non-empty agent, provider, model, language, and idempotency key, and an existing content item (`not_found`). An equivalent submission is a task with the same key and the same kind, content, agent, provider, model, and language. If an equivalent task is active (`queued` or `running`), submit returns it with `created: false` and writes nothing. If the latest task for the key succeeded and is equivalent, submit returns it the same way. The same key with different identity fields is a `conflict` and writes nothing. Otherwise submit creates a `queued` task whose `parentTaskId` is the latest task for the key when one exists (a retry after failure or cancellation), else `""`.
- **Regenerate.** Uses the same input and equivalence rules, but never reuses. While an equivalent active task for the key exists, regeneration is a `conflict`. Otherwise it creates a new `queued` task linked to the latest task for the key as its parent. Completing a regenerated summarize task stores summary version `max(existing versions for the item) + 1`, so regeneration advances the artifact version.
- **Lifecycle.** Transitions follow the legacy state machine. `startTask` moves `queued` to `running` and stamps `startedAtMs`. `cancelTask` moves `queued` or `running` to `cancelled`. `failTask` moves `queued` or `running` to `failed` and requires a non-empty error code and message. Completion moves `running` to `succeeded` only. Every other transition, including starting a succeeded task, cancelling a terminal task, and completing a cancelled task, is a `conflict` and writes nothing. Terminal transitions stamp `completedAtMs` and clear or set the error fields in the same transact.
- **Stream.** `streamTaskText` accepts a non-empty delta only while the task is `running`. Streamed text is not persisted, matching the legacy in-memory stream buffers; the first delta stamps `firstResultAtMs` (a wall-clock timestamp of the first result) in one transact, and later deltas return the running task unchanged without a transact. The runner accumulates text outside the store and passes final content to the completion methods.
- **Complete summary.** The task must be a `summarize` task in `running` (`invalid` for the wrong kind, `conflict` for the wrong state). Claims must be non-empty, each claim needs non-empty text and at least one citation, and each citation must reference a succeeded version belonging to the task item, a block belonging to that version, a half-open rune range inside the block, a page equal to the block page (filled from the block when omitted), a quote whose rune count equals the range length, and a quote equal to the normalized blob slice at that range. Any mismatch fails closed before the transact, so no summary, claim, citation, or task write survives. On success, the summary, its claims, and its citations are written in the same transact that moves the task to `succeeded` with `resultResourceId` set to the summary resource id. Agent, model, and language on the summary come from the task record.
- **Complete chat.** The task must be a `chat` task in `running`. Content must be non-empty. Citations are optional (legacy assistant replies may carry none), but every supplied citation is validated exactly as for summaries. On success, the assistant message (with the next per-item `sequence`, which is `max(existing sequences) + 1` starting at 1) and its citations are written in the same transact that succeeds the task with `resultResourceId` set to the message id.
- **Cancel and fail.** Neither writes a result artifact or a chat or summary row. A cancelled task carries no result and no error. A failed task carries its error code and message and no result. Neither can be completed afterwards.
- **Restart reconciliation.** `open` reconciles before reporting, and `reconcileTasks()` exposes the same step. Every task still `queued` or `running` becomes `failed` with error code `interrupted` and message `the app stopped while the task was running`, with `completedAtMs` and `updatedAtMs` stamped and identity, start, and first-result times preserved. No task is retried silently. Reconciliation is idempotent. When nothing is pending it performs no transact and the generation does not move, so a second reconcile or a second open is a no-op. The interrupted tasks are returned as copies.

## Reads

All reads are bounded at 200 rows, like the other service lists. `listTasks` filters by the optional content, kind, and state fields and returns newest `createdAtMs` first with task id descending as the tiebreak. `listSummaries` returns newest version first with resource id descending as the tiebreak. `listChatMessages` returns `sequence` ascending, which is the visible history order for the item. `getTask` and `getSummary` return `not_found` for unknown ids and `invalid` for malformed ids.

## Validation

`validateLibraryState` requires all six collections and checks, fail-closed with `store` errors:

- Task id shape (`tk_`) and uniqueness; known kind and state; non-empty agent, provider, model, language, and idempotency key; a content id that references an existing item; well-formed parent and result ids; `attempts` at least 1; integer timestamps with state-consistent lifecycle times (a queued task has no start, first-result, or completion time; a running task has a start and no completion; a succeeded task has start and completion, a result, and no error; a failed task has a completion and an error code; a cancelled task has a completion, no result, and no error; first result is never before start, completion is never before creation or start).
- Idempotency key groups share one identity (kind, content, agent, provider, model, language), at most one task per key is active, and parent links resolve to an earlier task with the same key without cycles.
- Summary rows reference an existing item and a succeeded summarize task for that item whose result pointer names the summary; summary agent, model, and language equal the task identity; summary versions are unique per item; claim ordinals are contiguous from 0 per summary and every summary has at least one claim.
- Chat rows reference an existing item and a chat task for that item; sequences are unique per item; user turns carry no agent identity; assistant identity equals the task identity, its task succeeded, and a task has at most one assistant reply.
- Every summary and chat citation references an existing parent and claim or message, ordinals are contiguous from 0 per claim or message and every claim has at least one citation, no citation hangs off a user turn, and each citation's version belongs to the artifact item, its block belongs to that version and item, its range lies inside the block, its page equals the block page, and its quote rune count equals the half-open range length.
- Every succeeded task resolves its result pointer to the artifact it produced. A summarize task resolves to its summary. A chat task resolves to its assistant message, or, for legacy rows written before this unit (legacy chat completion left the pointer empty), through its sole assistant reply; the service always writes the pointer. A discover-relations task with a result pointer resolves to a relation carrying that task id.

The validator has no blob access, so the exact normalized-blob slice check lives in the service at write time, as for relations. Because the collections are required arrays, generations written before this unit fail closed until the converter unit regenerates them with the converted agent rows.

## Deviations and not implemented

- Reconciliation on open also fails `queued` tasks. Legacy reconciliation interrupted only `running` tasks and left queued tasks to resume; this unit follows the brief, which requires both to fail as interrupted and never retry silently.
- `firstResultAtMs` is the wall-clock time of the first streamed delta. Legacy stored elapsed milliseconds since start. The brief lists first result among the task timestamps.
- Chat completion writes `resultResourceId` on the task. Legacy `CompleteChat` left it empty. The validator still accepts the legacy empty-pointer shape for converted rows.
- Submission equivalence compares the full identity tuple, not only the key. The legacy store looked tasks up by key alone, which was equivalent in the legacy app because its keys were hashes of the identity fields. A reused key with different fields now fails closed instead of silently returning another task.
- Runtime identity observed during a run (the legacy `SetTaskRuntime` step) is not ported. Tasks carry the requested agent, provider, and model, and completions derive agent, model, and language from the task record.
- Creating the visible user turn at chat submission (legacy `SubmitChatTask`) is not in this unit. The validator accepts converted user rows, and `role` is stored on every message.
- Completion for `discover_relations` tasks is not in this unit. Those tasks support the full lifecycle, and relation evidence continues to enter through `suggestRelation`, which already validates its citations. `completeSummaryTask` and `completeChatTask` reject a discover-relations task as `invalid`. Nothing returns `not_implemented`.
- Legacy cursor pagination for tasks, summaries, and chat history is not ported; reads follow the existing bounded-slice pattern used by the tags and relations lists.
- No provider or runner is wired. Streaming here records the first-result time only; a later runner unit owns producing text and calling the completion methods.
- The offline converter is unchanged. It still folds legacy summaries into `agentCitations` and defers `agent_tasks` and chat tables; placing converted rows into these collections belongs to the converter unit.

## Verification

Each file ran on its own under a scratch `HOME` nested in the granted data directory, with the measured PDF fixture (8258 bytes) copied into the data directory:

```bash
HOME=<scratch-home> \
MAX_READER_DATA_DIR="<scratch-home>/Library/Application Support/Max Reader" \
MAX_PDF_FIXTURE="<scratch-home>/Library/Application Support/Max Reader/fixture.pdf" \
nsh check
nsh test src/core/core.test.tsx
nsh test src/core/corrections.test.tsx
nsh test src/core/service.test.tsx
nsh test src/core/api-singleflight.test.tsx
nsh test src/core/api-reading-notes.test.tsx
nsh test src/core/api-tags.test.tsx
nsh test src/core/api-relations.test.tsx
nsh test src/core/api-agent.test.tsx
nsh test src/core/reading-notes.test.tsx
nsh test src/core/tags.test.tsx
nsh test src/core/relations.test.tsx
nsh test src/core/agent-tasks.test.tsx
```

Outputs are recorded in the task report (67 core tests pass across the twelve files, and `nsh check` passes). This verifies the core and API layers only, not the packaged app, a corpus run, or any real Pi or fx provider run.
