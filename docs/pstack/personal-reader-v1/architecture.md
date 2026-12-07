# Personal reader production architecture

## Decision

Build one local macOS app process. MyGo hosts a React Webview. Go owns all domain rules, SQLite, local files, extraction, Agent tasks, and adapter subprocesses. There is no HTTP sidecar, Node service, separate vector database, or frontend-owned business state.

Pin MyGo `v0.11.1` for the shell and SQLite plugin. Re-run the nine SQLite behavior checks on that version before the first store implementation lands.

The architecture uses candidate 3 as its base. It adds the store critical section and reversible merge markers from candidate 1, plus saved passages and confirmed Agent deletion from candidate 2. `architecture-arena.md` records the comparison.

## State ownership

| State | Owner | Consumers |
| --- | --- | --- |
| Domain transitions and validation | `internal/domain` | App services and store plans |
| SQLite rows and migrations | `internal/store` | App services |
| Original files and extracted text | `internal/blob` | Ingest, Reader, and Agent context packing |
| Capture and parser execution | `internal/ingest` | App services |
| Task rows and artifact commits | `internal/app` | IPC and adapter supervisor |
| Pi and fx subprocesses | `internal/agent` adapters | Agent supervisor only |
| View state and transient form state | React | User interaction |

React renders DTOs and calls bound Go methods. It never decides reading state, merge results, citation validity, relation visibility, or task completion.

## Core records

All database timestamps are signed 64-bit Unix milliseconds. Domain code can use `time.Time`. Conversion occurs only in the store. IDs are generated before commit and have distinct types for content, versions, resources, tags, relations, notes, and tasks.

### Resource and content

`Resource` is the taggable and relatable registry. Its kinds are `content_item`, `passage`, `highlight`, `note`, and `summary`. Transient Chat messages and relations are not Resources.

`ContentItem` is the canonical item queried by every view. It contains:

- Content type and current version.
- `ReadingState` of `unread`, `reading`, or `finished`.
- Optional `CompletionKind` of `read` or `skimmed`.
- Progress in basis points.
- Acquisition, last-opened, completion, archive, triage, Shortlist, and explicit plan timestamps.

`ContentVersion` is immutable after successful extraction. It records source aliases, original and normalized text hashes, parser and sanitizer identities, extraction state, failure information, local blob references, and retrieval metadata. A changed extraction creates a new version. Existing citations and highlights remain bound to their original version.

`TextBlock` identifies a normalized passage with a version, block index, character range, optional PDF page, and stable anchor. Large block text stays in blobs. SQLite stores locators and bounded search chunks.

### Reading

Open moves `unread` to `reading`, sets last-opened time, and performs triage. Ordinary Open preserves `finished`. An explicit Reopen command moves `finished` to `reading` and clears only the current completion fields. Archive never changes reading state.

Only `Finish(read)` or `Finish(skimmed)` completes an item. Opening, reaching maximum progress, Summary, and Chat never complete it.

`ReadingEvent` is an append-only audit record owned by Go. Open, Progress, Finish, Reopen, Archive, Shortlist, Plan, and Triage each append an event in the same commit as the current-state update. `ContentItem` remains the current-state authority. Completion history and weekly review query immutable events, so Reopen cannot erase earlier `read` or `skimmed` history.

Continue Reading includes opened items with `reading` state and a last-opened timestamp. It does not require nonzero progress.

Inbox means `triaged_at_ms IS NULL`. Opening for reading, Shortlist, Keep in Library, and Archive perform triage. Summary alone does not.

Today has three separate sources:

- Continue Reading.
- Shortlist.
- `ReadingRecommendation` records created by explicit Agent tasks.

`TodayOverride` is a Go-owned persisted record with item ID, position, hidden time, and update time. Today Reorder and Hide IPC commands write it through the store. Removing an item from Today never clears Shortlist. React holds only transient drag state.

`ReadingRecommendation` stores item ID, originating task, reason, creation time, and `suggested` or `dismissed` status. Recommendations are not Relations.

### Tags

`Tag`, `TagAlias`, `TagAssignment`, `TagMerge`, and `TagAudit` own tagging. Canonical names are unique after normalization. Humans can create, assign, rename, merge, and delete. Every assignment stores origin, optional reason, optional Agent task ID, and creation time. Agent and human origins remain visible on tags and assignments.

Agents can create, assign, and merge without per-action approval. Merge uses fixed statements and row roles:

- `moved` identifies assignments transferred from the source.
- `duplicate` identifies source assignments hidden because the target already had them.
- Old names and aliases move to the target.
- A merge audit stores counts and identity changes.

Undo reverses only rows carrying that merge ID and role. It preserves later user removals. A later merge that touches the affected rows marks the earlier merge superseded instead of allowing a corrupt undo. Repeating an identical merge is a no-op.

Tag deletion removes assignments and aliases without deleting content. An Agent-originated deletion requires explicit user confirmation in the IPC command. No autonomous Agent path can issue that confirmation.

### Relations and citations

Relation types are `related`, `extends`, and `contradicts`. Direction matters. A suggestion is scoped to its source and target versions with `UNIQUE(from_resource_id, to_resource_id, type, from_version_id, to_version_id)`. Never sort the resource pair. `RelationDismissal` remembers that exact directed version pair. A later version can produce a new suggestion without erasing the earlier dismissal.

A Relation has a rationale, origin, evidence, and status `suggested`, `pinned`, or `dismissed`. Evidence-backed Agent suggestions are visible in Related and labeled Suggested. Pin prioritizes them. Dismiss hides them. Similarity alone never creates a Relation. Cards count the latest visible relation for each directed resource triple and distinguish pinned from suggested.

Cards distinguish pinned and suggested relation counts. This preserves the unread-to-prior-reading connection without presenting suggestions as human-confirmed facts.

A Citation stores an exact source slice, version, block, offsets, and optional PDF page. A PDF Citation must include the page whenever extraction provides one. The model proposes a quote. Go locates it in normalized source text and computes the offsets. An unlocatable quote fails validation and creates no artifact. The initial version has no full-screen graph.

Highlights and saved Passages use the same version-bound anchor. Saved Passages are Resources and can be tagged independently of Highlights. Text selection exposes Go commands for Save Passage, Highlight, Tag, Note, Ask Agent, and Relation. Every command verifies the selected source slice before creating a record.

### Notes and Summaries

Every successful Summary task creates a new Summary Resource. Regeneration never overwrites an earlier Summary. Each claim links directly to its citations. Summary records and the visible UI include Agent and model identity.

Notes contain Markdown, source and passage citation links, and append-only revisions. Agent edits carry an expected parent revision. A conflict produces a diff instead of an overwrite. Saving Summary or Chat content into a Note requires an explicit user command.

Chat sessions and messages belong to the app. Each assistant message stores its Agent and model identity and citations. Each turn is a separate task, and every task UI shows Agent and model identity. Adapter session IDs remain opaque diagnostics.

## Product views and presentation

The app UI is English. Content types are Blog, X Post, Tech Report, and Paper. Today, Inbox, Timeline, Library, Notes, Reader, Related, and Tag are views over canonical records.

Today uses a queue and shows total estimated reading time without automatic deadlines. Weekly review uses `ReadingEvent` history for finished and skimmed counts and current records for saved, archived, and stale counts. Stale means unread and acquired before a user-visible threshold, which defaults to 30 days and can be changed. Weekly review has no streaks or punitive indicators.

Timeline groups acquisition time by week and day and shows saved and remaining counts. Completion-history mode groups Finish events by week and preserves both `read` and `skimmed` after Reopen. Explicit plans use their own dates.

Library supports type, source, author, state, Tag, and date filters. Saved Views store validated filters and sort order. Users can pin views and Tags without copying content.

Cards show title, author, source, type, acquisition time, state, reading estimate, provenance-labeled Tags, available Summary, relation counts, and extraction or Agent failure. Reader has distinct source, Related, Notes, and Agent Chat regions. Chat begins in the item detail panel with the current item, selected text, and linked Notes. A shared detail panel across Today, Timeline, and Library presents Summary, citations, explained Relations, and Tags. The Notes view lists user Notes and saved Agent output. Citation navigation opens Reader and selects the cited source slice.

Keyboard actions call the same Go commands as pointer actions for capture, search, Shortlist, Archive, Tag, and Agent tasks. Theme, density, focus, and mixed-language wrapping follow `DESIGN.md`.

## Go modules

```text
cmd/reader                 Process startup and MyGo lifecycle
internal/domain            Pure types, transitions, and quote location
internal/store             Schema, migrations, bounded reads, and fixed write batches
internal/blob              Content-addressed files and atomic rename
internal/ingest            Fetch, canonicalization, parsers, and sanitization
internal/agent             Task contract, context packing, and output validation
internal/agent/pi          Pi RPC transport
internal/agent/acp         fx ACP v1 transport
internal/app               Use cases and composition
internal/ipc               MyGo-bound DTO services
frontend                   React views and generated MyGo client
```

Only `internal/store` imports MyGo SQLite. Only adapter packages import Pi or ACP types. `internal/domain` imports no other app package. Domain packages contain no SQL text.

## Store critical section

MyGo SQLite accepts fixed statement batches and cannot read rows inside its transaction. Every write therefore uses this shape:

```go
func (s *Store) Write(
    ctx context.Context,
    name string,
    plan func(context.Context, Reader) ([]Stmt, error),
) (WriteResult, error)
```

`Write` holds one mutex across the plan reads and `sqlite.Transaction`. This prevents another writer from changing the preconditions between planning and commit. The callback performs bounded reads, calls pure domain transitions, generates IDs, and returns engine-neutral `Stmt` values.

An empty statement list is a no-op. Preconditions are repeated in guarded `UPDATE` statements where a row state matters. A row-count mismatch returns a conflict.

Every list and search API requires a page size and cursor. Body text is never returned in an unbounded SQLite query. FTS uses bounded chunk rows. No code toggles foreign keys or executes multiple SQL statements in one `Stmt`.

Blobs use temporary files and atomic rename. A blob becomes visible before the database batch that references it. Startup removes stale temporary files and unreferenced partial output.

## Capture and extraction

Use `codeberg.org/readeck/go-readability/v2` for HTML and `go-pdfium` with the WebAssembly backend for PDFs. Both run with `CGO_ENABLED=0`.

The ingestion boundary records parser and sanitizer versions. Sanitization preserves paragraph boundaries, uses NFC, removes disallowed controls, and handles the observed PDFium hyphen marker. It never summarizes, translates, or reorders content.

Extraction quality gates check nonempty content and plausible word boundaries. Thresholds come from corpus cases, not untested constants. The rejected `ledongthuc/pdf` output is a regression case for concatenated words.

Capture deduplicates through canonical URLs, verified aliases, and content hashes. Titles never merge items. Duplicate capture returns the existing item without changing user state.

Pending and failed items remain visible and retryable. They cannot produce Summary, Citation, Relation, or Chat artifacts. Capture does not bypass paywalls, login walls, or access controls. The initial Reader renders normalized blocks and opens the original source externally. Third-party embeds are cut from the initial version.

A single Bind call for a large PDF is unproven. The desktop core phase tests a realistic file. Chunked transfer remains behind the same `ImportPDF` method if the direct call fails.

## Agent task contract

React and app services use one contract:

```go
type Runner interface {
    Run(context.Context, RunSpec, EventSink) (RawResult, error)
}

type RunSpec struct {
    Kind          TaskKind
    Agent         AgentID
    Provider      string
    Model         string
    Language      string
    Context       ContextPack
    IdempotencyKey string
}
```

Task kinds are `summarize`, `chat`, and `discover_relations`. Task states are `queued`, `running`, `succeeded`, `failed`, and `cancelled`.

Equivalent active submissions reuse the task. Explicit regeneration creates a linked task and a new artifact. Result rows and terminal status share one fixed commit. Cancellation writes no knowledge artifact. Settings define a default Agent per task kind, and each run can override it. A failed Agent never triggers another Agent automatically. Retry With Agent is an explicit user command that creates a linked task and preserves the failed attempt.

All live acceptance runs use provider `magpie` and model `dgx-spark/Inkling-2-Mini` for both Pi and fx. The adapter must observe and record that exact selection. A default-model run is not target-model acceptance. Credentials, provider base URLs, and session secrets never enter task records or evidence.

Agent output uses Chinese by default with language tag `zh-Hans`. Each run can override it. Source quotations remain in the source language.

### Context and permissions

Context packs contain only required source blocks, selected text, linked notes, Chat history, and relation candidates. FTS and tags provide the initial candidate source. Embeddings remain a later derived index.

Long-document Summaries declare their coverage. When the full text exceeds the context budget, the prompt includes selected blocks and the UI labels the Summary as partial. Claims can cite only supplied blocks. The initial version does not claim whole-document comprehension after truncation.

Pi runs with the spike-proven isolation flags and no tools. ACP advertises no filesystem, terminal, or elicitation capabilities. Any unexpected tool or permission request fails the task. Initial tasks expose no additional action that needs an approval dialog.

Captured content is delimited as untrusted data. Provider disclosure occurs before first use. Tasks never send the whole Library.

### Structured output

Summary, Chat, and Relation tasks require one `<final_json>` envelope. Go parses the last complete envelope and treats all outside text as diagnostics.

This rule excludes fx bootstrap notices structurally. There is no substring notice registry. Missing or invalid JSON fails the task without an artifact.

Output validation resolves every quote and enforces task-specific invariants. Summary claims require citations. Relations require a valid target, rationale, and evidence. Chat citations use the same locator.

The envelope can also contain validated `tag_operations`. Create, assign, and merge operations are applied in the same result commit with Agent provenance and the task ID. Targets must be Resources supplied in the context pack, and new relations or operations outside that pack are rejected. An Agent delete operation is only a deletion proposal. It becomes executable only through a later user-confirmed IPC command. This structured result is the initial Agent tagging channel; it requires no filesystem or shell tool.

### Pi completion

Pi uses one ephemeral RPC process per task attempt. Target acceptance passes `--model magpie/dgx-spark/Inkling-2-Mini` and verifies `get_state` plus assistant message metadata before accepting the result. Startup has a first-response deadline. The final assistant `message_end` supplies raw text. `agent_settled` is the only terminal signal. Prompt and abort responses are acknowledgements.

An unsupported prompt disposition or an unknown lifecycle event fails closed. EOF before settlement is an adapter failure.

### fx completion

fx uses `coder/acp-go-sdk` `v0.20.0`. One ephemeral process and ACP session execute each attempt. The `session/prompt` stop reason is terminal. Cancellation uses `session/cancel` and still waits for that response.

Provider and model selection must be visible in fx session options or startup state. For target-model acceptance, launch fx with `FX_PROVIDER=magpie` and `FX_MODEL=dgx-spark/Inkling-2-Mini`. Do not use the `fx acp --provider` flag on the tested fx build because it failed during `session/new`. Confirm both values in `session/new` and the `session/set_config_option` responses. Authentication requirements produce a user-facing auth failure. No fallback is attempted.

## IPC and UI refresh

Bound services expose use cases such as Capture, Library, Reading, Tags, Relations, Notes, Today, Settings, and Agent. DTOs contain only serializable values and stable error codes.

The initial refresh model uses persisted DTOs. React refreshes after each mutation, on window focus, and while extraction or Agent tasks are active. It does not depend on an unproven Go-to-page event stream or a durable frontend event log. A later typed-event optimization needs its own spike.

React keys task submissions on the canonical request and lets Go enforce idempotency. It does not generate database mutation identities.

## Startup and recovery

Initialization runs inside `App.WhenReady` because MyGo generation can execute `main` before `App.Run`.

Startup performs these operations:

1. Acquire the single-instance lock and open the data directory.
2. Open SQLite, assert foreign keys, and run fixed-batch migrations.
3. Mark previous running Agent tasks `failed` with `interrupted`.
4. Requeue queued tasks and pending extraction from stored originals.
5. Remove temporary blobs and rebuild missing derived search chunks.
6. Start workers and open the window.

Interrupted tasks never rerun automatically. A user retry creates a new linked task. Repeating reconciliation converges without duplicate artifacts.

## Verification

Unit and contract tests use temporary directories and fake transports. Replay the Pi and fx spike frames through the real normalizers, including settlement order and bootstrap chunks.

The project verification skill drives the real Webview through MyGo automation. It waits for `idle`, uses polled `eval`, captures screenshots, checks database-visible side effects through public app behavior, and cleans up only its own process and data directory.

Use an `e2e` build during development. Before final acceptance, build and launch a local debug-packaged `.app` with the SQLite native library and PDFium asset. Installer publication, signing for distribution, and notarization remain outside the initial grant.

Final acceptance imports the independent 20-item corpus twice, with five items per content type and three topic clusters. Each cluster contains read, unread, supporting, and contradictory items. The source manifest includes retrieval metadata, content hashes, and expected evidence-based Relations. Raw fixtures use an isolated development cache, and normal first launch imports nothing.

The six deterministic anomaly replays cover duplicate URLs, dead links, restricted extraction, long PDFs, missing body text, and prompt injection. Repeated import creates no duplicate items or assignments. Pending and failed extraction produce no Summary, Citation, Relation, or Chat knowledge.

Acceptance also covers provenance, human rename, Agent create and merge, merge undo, confirmed deletion, reading and skim history after Reopen, Today without an Agent, Timeline counts, Summary and Chat leaving reading unfinished, Summary, Chat, and Relation citation resolution and navigation, relation direction and version dismissal, prompt injection, Pi, fx, cancellation, restart, and the shared UI path. Both live adapters use the pinned target model. Exact model prose is never a test expectation.
