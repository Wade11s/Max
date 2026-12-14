# Max native NSH migration architecture

## Goal and smallest change

Goal: preserve the current Max macOS product while removing Go, MyGo, React WebView, and any Node sidecar from the runtime.

Smallest change at this stage: one evidence-based architecture. No production code, build, commit, data migration, or legacy deletion is part of this artifact.

## Mode decision

Selected mode: **TSX with Rust**. Rust owns all domain truth, SQLite, blobs, extraction, Agent protocol work, and command execution. TSX renders native views and owns only transient view state. The bridge carries DTOs and commands. It never carries a second copy of business truth.

This choice follows the measured evidence. Both remaining modes pass the same storage, HTML, PDF, subprocess, and live protocol probes. Mixed mode has stronger measured UI evidence: 6 packaged journeys and 8 macOS layout checks, against 4 journeys and 3 checks for pure Rust. It also needs 479 UI and process source lines, against 872 for pure Rust. The 55 ms measured TSX edit feedback makes the high-risk Reader and accessibility work practical to iterate.

The cost is real. Mixed mode ships 51,962,339 package bytes, against 33,768,899 for pure Rust. The measured difference is 18,193,440 bytes. Median idle RSS is 112,416 KiB, against 104,176 KiB, a difference of 8,240 KiB. Cold process start was inconclusive under high load, so this architecture makes no speed claim. The QuickJS runtime and typed `nshm` calls add a bridge that must stay thin. DTO mirrors are allowed only for rendering.

Rejected alternatives:

- **Pure Rust.** Rejected for the full migration because its measured UI evidence is thinner, its UI code is 872 lines, and no automatic restart was observed in the measured `nsh run` session within 120 seconds. Its smaller package and lower memory are real benefits, not enough to override unproven Reader selection and dialog fidelity. Revisit only if a first vertical slice proves native Reader text, selection, dialogs, and accessibility at the required fidelity.
- **Pure TSX.** Rejected because NSH 0.8.1 has no built-in SQLite or PDF extraction module in the measured standard catalog. An external storage or parser sidecar would violate the final runtime constraint.
- **`readability-rs.text` for HTML.** Rejected by the extraction comparison. It produced 1,477 characters and dropped paragraph breaks. `TextView.plain_text` on extracted HTML produced the legacy 1,411 characters.
- **`pdfium-embed::page_text` with a rectangle.** Rejected by the extraction comparison. It clipped the smoke PDF to 4,918 bytes. The raw `text_page` character stream plus newline normalization matched the legacy 7,359 characters.
- **Checking guards after commit.** Rejected as a baseline reliability defect. Guard checks move inside the transaction and run before commit.
- **Reimplementing domain rules in TSX.** Rejected because it creates two sources of truth for reading state, citation validity, merge results, and task completion.

## Evidence boundary

Inputs used:

- `docs/pstack/nsh-migration/frame.md`
- `docs/pstack/nsh-migration/data-contract.md`
- `docs/pstack/nsh-migration/baseline/matrix.md`
- `docs/pstack/nsh-migration/inventory/domain.md`
- `docs/pstack/nsh-migration/inventory/ui.md`
- `docs/pstack/nsh-migration/inventory/nsh-capabilities.md`
- `docs/pstack/nsh-migration/mode-experiments/decision-table.md`
- `docs/pstack/nsh-migration/mode-experiments/live-protocol/report.md`
- `docs/pstack/nsh-migration/mode-experiments/extraction-comparison.md`
- Legacy schema and domain sources under `internal/store` and `internal/domain`
- Legacy design generator `tools/design/tokens.mjs`
- Legacy architecture `docs/pstack/personal-reader-v1/architecture.md`

Evidence labels in this document:

- `measured`: present in shared evidence or source at the migration baseline.
- `inferred`: an architecture decision that follows measured evidence but is not yet implemented here.
- `unknown`: required evidence is missing and must be gathered before the relevant gate.

No NSH API is invented. API surfaces that are still probes use the words `PROBE` and must come from generated `.nsh/types` or a local fixture before implementation. Capabilities named without an API shape are product requirements, not asserted calls.

## Principles that shaped the design

- **Foundational Thinking.** Records and ownership come before views or commands.
- **Model the Domain.** State machines replace scattered booleans for versions, reading, tasks, relations, and merges.
- **Type System Discipline.** Semantic primitives are newtypes and database rows are parsed at the store boundary.
- **Boundary Discipline.** Guards live at the store and adapter boundaries. Pure transition functions stay framework-free.
- **Make Operations Idempotent.** Migration, capture, task settlement, and blob cleanup converge after a crash or repeat.
- **Separate Before Serializing Shared State.** One Rust store owns writes. Agent streaming state stays outside durable truth.
- **Experience First.** Mixed mode was selected to protect Reader, layout, and accessibility fidelity over package size.
- **Build the Lever.** Rerunnable replay, comparator, and acceptance drivers are part of each slice.
- **Test Behavior, Not Implementation.** Gates assert user-visible results and database facts, not private call order.
- **Prove It Works.** A slice passes only against the packaged app, real databases, and real Agent processes.
- **Sequence Work into Verifiable Units.** Each slice ends at a checked commit and a named gate.
- **Explain the Number.** Mode costs carry sample context and the cold-start claim is marked inconclusive.
- **Outcome-Oriented Execution.** Temporary coexistence ends at explicit gates. No permanent compatibility layer is kept.
- **Migrate Callers Then Delete Legacy APIs.** Callers move first, then the legacy subsystem is deleted in the same wave.
- **Laziness Protocol.** The selected shape has one store, one bridge, and one token source. No extra compatibility abstraction is added.

## Module boundaries

These are project modules, not NSH APIs.

| Module | Language | Owns | Does not own |
| --- | --- | --- | --- |
| `domain` | Rust | Pure records, validation, transitions, quote location | SQL, files, UI, subprocesses |
| `store` | Rust | `reader.db`, schema, migrations, fixed transactions, bounded reads | Domain policy, file contents |
| `blob` | Rust | `blobs/sha256`, temp files, atomic rename, hash verification | Database rows |
| `ingest` | Rust | Fetch, canonicalize, extract, normalize, block and chunk formation | Domain transitions, UI state |
| `agent` | Rust | Pi and fx transports, identity gate, stream parsing, cancellation | Durable task truth |
| `supervisor` | Rust | Queued work, child handles, streaming buffers, retry commands | Canonical task rows |
| `app` | Rust | Use cases and composition | Framework-specific DTOs |
| `ipc` | Rust | Command parsing, DTO validation, stable error codes | Business decisions |
| `ui/theme` | TSX | Semantic token mapping, theme selection mirror | Token values |
| `ui/controls` | TSX | App-owned controls | Domain state |
| `ui/views` | TSX | Screens and transient interaction state | Persisted records |
| `ui/reader` | TSX | Text presentation, selection gesture, citation navigation | Selection truth before save |
| `verify` | Rust and scripts | Replay, comparator, packaged-app driver | Product data |

The command surface is internal. Examples are `CaptureUrl`, `CapturePdfPath`, `OpenContent`, `RecordProgress`, `Finish`, `Reopen`, `SavePassage`, `Highlight`, `CreateNote`, `EditNote`, `MergeTags`, `UndoMerge`, `SuggestRelations`, `SubmitTask`, `CancelTask`, `SaveSummaryAsNote`. TSX calls these commands through generated bindings. It never writes SQLite directly.

## Typed domain records

Rust-like pseudocode defines the target shapes. These are domain types, not SQL rows. SQL rows are parsed into these types at the `store` boundary.

### Semantic primitives

```rust
newtype ContentId("ci_");
newtype VersionId("cv_");
newtype BlockId("tb_");
newtype ResourceId("rs_");
newtype TagId("tg_");
newtype TagMergeId("tm_");
newtype AssignmentId("ta_");
newtype AuditId("au_");
newtype RelationId("rl_");
newtype NoteId("nt_");
newtype TaskId("tk_");
newtype EventId("ev_");
newtype RecommendationId("rc_");
newtype SavedViewId("sv_");

newtype Sha256Hex;       // 64 lowercase hex characters
newtype MediaType;
newtype RuneIndex(u32);
newtype BasisPoints(u16); // validated 0..=10000
type Millis = i64;
```

IDs keep the legacy prefixes and textual form. Generated identifiers are normalized during comparison. No identifier is parsed from user input without validation.

### Core records

```rust
enum ResourceKind { ContentItem, Passage, Highlight, Note, Summary }

struct Resource { id: ResourceId, kind: ResourceKind }

enum ContentType { Blog, XPost, TechReport, Paper }
enum ReadingState { Unread, Reading, Finished }
enum CompletionKind { Read, Skimmed }

struct ContentItem {
    id: ContentId,
    kind: ContentType,
    title: String,
    author: String,
    source: String,
    canonical_url: String,
    current_version: VersionId,
    reading: ReadingState,
    completion: Option<CompletionKind>,
    progress: BasisPoints,
    acquired_at: Millis,
    last_opened_at: Option<Millis>,
    completed_at: Option<Millis>,
    archived_at: Option<Millis>,
    triaged_at: Option<Millis>,
    shortlisted_at: Option<Millis>,
    planned_for: Option<Millis>,
    updated_at: Millis,
}
```

`ReadingFinished` requires `completion` and `completed_at`. Other states require neither. Archive, triage, shortlist, and plan are independent fields. Progress never completes an item.

```rust
enum ExtractionState { Pending, Succeeded, Failed }
enum BlockKind { Paragraph, Heading, Quote, Code, ListItem }

struct BlobRef { hash: Sha256Hex, size: u64, media_type: MediaType }

struct ContentVersion {
    id: VersionId,
    content_id: ContentId,
    ordinal: u32,
    state: ExtractionState,
    original: BlobRef,
    normalized: Option<BlobRef>,
    parser: String,
    sanitizer: String,
    retrieval: String,
    aliases: Vec<String>,
    failure_code: String,
    failure_message: String,
    created_at: Millis,
    finalized_at: Option<Millis>,
}

struct TextBlock {
    id: BlockId,
    content_id: ContentId,
    version_id: VersionId,
    index: u32,
    start: RuneIndex,
    end: RuneIndex, // half-open
    page: Option<u32>,
    anchor: String,
    kind: BlockKind,
}

struct SearchChunk {
    block_id: BlockId,
    content_id: ContentId,
    version_id: VersionId,
    ordinal: u32,
    text: String, // at most 1200 runes
}
```

A `ContentVersion` is immutable after it reaches `Succeeded` or `Failed`. A changed extraction creates a higher ordinal. Citations stay bound to their original version.

```rust
enum ReadingEventKind {
    Open, Progress, Finish, Reopen, Archive, Shortlist, Plan, Triage,
}

struct ReadingEvent {
    id: EventId,
    content_id: ContentId,
    kind: ReadingEventKind,
    at: Millis,
    state: ReadingState,
    completion: Option<CompletionKind>,
    progress: BasisPoints,
    archived: bool,
    shortlisted: bool,
}
```

`ReadingEvent` is append-only. Each event snapshots state after the command. Completion history survives `Reopen`.

```rust
struct Citation {
    version_id: VersionId,
    block_id: BlockId,
    quote: String,
    start: RuneIndex,
    end: RuneIndex,
    page: Option<u32>,
}

struct Passage {
    resource: ResourceId,
    content_id: ContentId,
    version_id: VersionId,
    block_id: BlockId,
    quote: String,
    start: RuneIndex,
    end: RuneIndex,
    page: Option<u32>,
    created_at: Millis,
}

struct Highlight { /* same fields as Passage */ }

struct Note {
    id: NoteId,
    resource: ResourceId,
    content_id: ContentId,
    title: String,
    markdown: String,
    revision: u32,
    created_at: Millis,
    updated_at: Millis,
}

struct NoteRevision {
    note_id: NoteId,
    revision: u32,
    parent_revision: u32,
    title: String,
    markdown: String,
    origin: Origin,
    task_id: Option<TaskId>,
    created_at: Millis,
}

struct NoteLink {
    note_id: NoteId,
    resource_id: ResourceId,
    kind: LinkKind,
    content_id: ContentId,
    version_id: Option<VersionId>,
    block_id: Option<BlockId>,
    quote: Option<String>,
    start: Option<RuneIndex>,
    end: Option<RuneIndex>,
    page: Option<u32>,
    created_at: Millis,
}
```

Note edits carry an expected revision. A stale revision returns a conflict with current title and markdown. The UI shows a diff, never a blind overwrite.

```rust
enum Origin { Human, Agent }

struct Tag {
    id: TagId,
    name: String, // normalized, at most 64 runes
    origin: Origin,
    created_at: Millis,
    merged_into: Option<TagId>,
    merged_at: Option<Millis>,
}

struct TagAlias {
    name: String,
    tag_id: TagId,
    origin: Origin,
    merge_id: Option<TagMergeId>,
    origin_tag_id: Option<TagId>,
    created_at: Millis,
}

struct TagAssignment {
    id: AssignmentId,
    tag_id: TagId,
    resource_id: ResourceId,
    origin: Origin,
    reason: String,
    task_id: Option<TaskId>,
    merge_id: Option<TagMergeId>,
    merge_role: Option<MergeRole>,
    created_at: Millis,
}

enum MergeRole { Moved, Duplicate }

struct TagMerge {
    id: TagMergeId,
    source: TagId,
    target: TagId,
    source_name: String,
    target_name: String,
    origin: Origin,
    moved: u32,
    duplicate: u32,
    created_at: Millis,
    undone_at: Option<Millis>,
    superseded_at: Option<Millis>,
}

struct TagAudit { /* action, origin, before, after, time */ }
struct TagDeleteProposal {
    id: String,
    task_id: TaskId,
    tag_id: TagId,
    tag_name: String,
    reason: String,
    created_at: Millis,
    resolved_at: Option<Millis>,
}
```

Agent tag operations are a sealed set: create, assign, merge, and delete request. Delete never executes from an Agent result.

```rust
enum RelationType { Related, Extends, Contradicts }
enum RelationStatus { Suggested, Pinned, Dismissed }

struct RelationKey {
    from: ResourceId,
    to: ResourceId,
    kind: RelationType,
    from_version: VersionId,
    to_version: VersionId,
}

struct Relation {
    id: RelationId,
    key: RelationKey,
    rationale: String,
    evidence: String,
    origin: Origin,
    status: RelationStatus,
    task_id: Option<TaskId>,
    created_at: Millis,
    updated_at: Millis,
}

struct RelationDismissal {
    key: RelationKey,
    dismissed_at: Millis,
}

struct RelationCitation {
    relation_id: RelationId,
    side: FromOrTo,
    ordinal: u32,
    citation: Citation,
}
```

`RelationKey` is directed. Endpoints are never sorted. A dismissal is scoped to the exact version pair.

```rust
enum TaskKind { Summarize, Chat, DiscoverRelations }
enum TaskState { Queued, Running, Succeeded, Failed, Cancelled }
enum AgentId { Pi, Fx }
enum Language { ZhHans, En }

struct RuntimeIdentity { provider: String, model: String, response_model: String }

struct AgentTask {
    id: TaskId,
    kind: TaskKind,
    state: TaskState,
    agent: AgentId,
    provider: String,
    model: String,
    language: Language,
    idempotency_key: String,
    content_id: ContentId,
    parent_task_id: Option<TaskId>,
    result_resource: Option<ResourceId>,
    attempts: u32,
    runtime: Option<RuntimeIdentity>,
    first_result_ms: u64,
    error_code: String,
    error_message: String,
    started_at: Option<Millis>,
    created_at: Millis,
    updated_at: Millis,
}

struct TaskInput {
    task_id: TaskId,
    question: String,
    selection_block_id: Option<BlockId>,
    selection_quote: Option<String>,
    selection_start: RuneIndex,
    selection_end: RuneIndex,
}

struct ChatMessage {
    id: String,
    content_id: ContentId,
    task_id: TaskId,
    role: ChatRole,
    text: String,
    agent: Option<AgentId>,
    model: Option<String>,
    language: Option<Language>,
    citations: Vec<Citation>,
    created_at: Millis,
}

struct Summary {
    resource: ResourceId,
    content_id: ContentId,
    task_id: TaskId,
    version: u32,
    claims: Vec<Claim>,
    agent: AgentId,
    model: String,
    language: Language,
    partial: bool,
    coverage: String,
    created_at: Millis,
}

struct TodayOverride {
    content_id: ContentId,
    position: i64,
    hidden_at: Option<Millis>,
    updated_at: Millis,
}

struct ReadingRecommendation {
    id: RecommendationId,
    content_id: ContentId,
    task_id: TaskId,
    reason: String,
    status: SuggestedOrDismissed,
    created_at: Millis,
    dismissed_at: Option<Millis>,
}

struct SavedView {
    id: SavedViewId,
    name: String,
    content_type: Option<ContentType>,
    reading_state: Option<ReadingState>,
    tag_id: Option<TagId>,
    sort: NewestOrOldest,
    pinned_at: Option<Millis>,
    created_at: Millis,
    updated_at: Millis,
}
```

## State machines

### Extraction version

```text
Pending -> Succeeded
Pending -> Failed
Succeeded -> terminal
Failed -> terminal
```

A retry creates a new version with `ordinal + 1`. No terminal version is edited. Pending and failed versions never produce Summary, Chat, Relation, or Citation knowledge.

### Reading

```text
Unread   -> Reading   on Open
Reading  -> Finished  on Finish(read | skimmed)
Finished -> Reading   on explicit Reopen
Progress, Archive, Shortlist, Plan, and Triage do not change the reading state.
```

Every command appends a `ReadingEvent` in the same transaction as the current row update. Completion fields are cleared only by `Reopen`.

### Agent task

```text
Queued   -> Running
Queued   -> Failed
Queued   -> Cancelled
Running  -> Succeeded
Running  -> Failed
Running  -> Cancelled
Terminal states have no outgoing transition.
```

An active idempotency key may have one `Queued` or `Running` row. A matching active submission reuses it. Regeneration creates a linked task with the prior task as parent. Cancellation writes no knowledge artifact. A late result for a cancelled task is rejected by a guarded state check.

Startup reconciliation marks every `Running` task `Failed` with `interrupted` and writes no artifact. It does not auto-retry. `Queued` work may resume idempotently through the supervisor.

### Relation

```text
Suggested -> Pinned
Suggested -> Dismissed
Pinned    -> Dismissed
Dismissed -> terminal for this directed version pair
```

A later version has a different key and may be suggested again. Pin changes priority, not direction.

### Tag merge

```text
Active -> Undone
Active -> Superseded
Undone and Superseded are terminal.
```

A repeated identical merge is a no-op while the original merge is active. Undo reverses only rows carrying the merge id and role. A later merge that touches those rows supersedes the earlier merge. Agent delete stays `Open` until a user-confirmed command sets `resolved_at`.

### Note revision

```text
revision 1 -> revision 2 -> ... monotonically
```

Each edit carries `expected_revision`. A mismatch returns a conflict with current content. Agent edits use the same rule.

## Single ownership map

| State | One owner | Consumers | Not an owner |
| --- | --- | --- | --- |
| Schema version and migration rows | `store` | All app reads | UI, ingest |
| All canonical tables | `store` | `app`, `ipc` | TSX |
| Original and normalized bytes | `blob` | `ingest`, Reader, context pack | `store` stores refs only |
| Text blocks and search chunks | `store` after `ingest` computes them | Reader, search, Agent | TSX |
| Reading current state and events | `store` | Today, Library, Timeline | TSX |
| Saved Passage and Highlight | `store` | Notes, Reader, Agent context | Selection gesture in TSX |
| Note content and revisions | `store` | Notes view, Agent context | Draft text in TSX |
| Tag canonical state, aliases, assignments, audits | `store` | Library, Agent context, UI | Agent parser |
| Relation rows and dismissals | `store` | Reader detail, Library | Agent parser |
| Today order and hide | `store` | Today view | Drag preview in TSX |
| Saved views and pin state | `store` | Library | Filter draft in TSX |
| Task row and terminal artifact | `store` | Agent panel, Agent page | Supervisor |
| Child process and stream buffer | `supervisor` | Adapter parser | Store, UI |
| Runtime identity observed from child | `agent`, then stored on task commit | UI, verification | Prompt text |
| Theme selection from system | NSH host, mirrored by `ui/theme` | All views | Store |
| Token values | Generated native token table from `tools/design/tokens.mjs` | All controls | Component literals |
| Focus, hover, drag preview, open panel, form draft | TSX view state | User interaction | Store |
| Single instance lock | Process bootstrap | Store open path | UI |

A DTO mirror in TSX is a render snapshot. It is refreshed after each command and never decides validity. This is the only bridge duplication allowed. [inferred, from the measured mixed-mode state ownership risk]

## Schema and blob compatibility

### Location

Set `nsh.json` `"dataDir"` to `${homeDir}/Library/Application Support/Max Reader`. This resolves through `nsh_engine::resolve_data_dir` in NSH 0.8.1. Do not use the NSH default under `com.max.reader`.

`MAX_READER_DATA_DIR` remains the override for isolated runs. Every verification launch sets it to a fresh scratch directory. No test uses the default location.

Compatible layout:

```text
reader.db
blobs/sha256/<two hex digits>/<remaining hash>
blobs/tmp
```

The Agent work directory stays adapter-specific. It is never evidence or domain truth.

### Opening an existing database

1. Acquire the single-instance lock and verify the resolved data directory.
2. Detect pending migration. If required, copy `reader.db` and rollback metadata to a verified backup before any write. Preserve permissions. Fail if the backup cannot be verified.
3. Open with foreign keys enabled. Refuse a schema version newer than 5.
4. Apply only missing migrations, versions 1 through 5, each in one transaction that includes its `schema_migrations` row.
5. Keep the exact legacy table shapes, indexes, checks, and foreign keys. Do not introduce version 6 for the migration.
6. Reconcile interrupted tasks, queued work, temporary blobs, and derived search rows without duplicate artifacts.
7. Keep the verified backup until the new store opens and all checks pass.
8. For verification copies, run `PRAGMA foreign_key_check` and `PRAGMA integrity_check`. [measured requirements from `data-contract.md`]

### Rollback and idempotency

On any failure, close the new connection, restore the backup atomically, and reopen. A second attempt reaches the same end state without duplicate migration rows, blobs, tags, relations, or tasks.

Capture deduplicates by canonical URL, verified alias, and original hash. A duplicate returns the existing item and does not change user state. This preserves the corpus second-import result.

Startup blob cleanup removes only `blobs/tmp` entries and unreferenced partial outputs that the run itself can identify. Content-addressed files are never overwritten. A file whose hash does not match its path is a failure, not a silent repair.

### Bounded queries

`store` owns one reader abstraction with these rules:

- Page size is 1 through 200. A list read fetches at most 201 rows to detect `has_more`.
- Every read supplies the bound internally. Callers cannot add `LIMIT`.
- List pages use keyset cursors.
- Body text and normalized blobs are never returned by unbounded list queries.
- FTS rows are bounded chunks of at most 1,200 runes.
- Search uses an explicit offset bound and records the bound for verification.

These rules preserve the measured legacy constraints without relying on UI serialization.

## Guarded writes and citation verification

All writes go through one `store` transaction constructor. The pseudocode is fixed:

```text
BEGIN IMMEDIATE
  run bounded plan reads
  call pure domain transition
  apply fixed statement batch
  verify each guarded statement changed exactly one row
  verify citation gates
  verify derived row counts when required
  if any check fails: ROLLBACK
COMMIT
```

This differs from the legacy MyGo path. The legacy implementation checks guard row counts after `Transaction` returns, so a mismatch is reported after the batch is durable. The new design checks before commit. This is a named reliability fix, not a behavior to reproduce.

Every citation-bearing write uses the same verification function inside the transaction:

1. The version exists, belongs to the claimed content, and is not `Pending` or `Failed`.
2. The block exists on that version and the content ids match.
3. `start` and `end` are half-open rune offsets within the block range.
4. A PDF citation carries the block page whenever extraction supplied one.
5. Load normalized bytes from `blobs/sha256/<two>/<rest>` and verify the stored hash and size.
6. Slice the normalized text by rune offsets.
7. Compare the slice to `quote` exactly.
8. Check that `end - start` equals the rune count of `quote`.

Writes using this gate include Passage, Highlight, Note link, Summary claim, Chat message, Relation citation, and Agent context-derived citation. Prompt-injection text remains data. A quote may reproduce it, but no instruction inside it is followed.

Agent result commits and terminal state share one transaction. The transaction checks that the task is still `Running` and that the idempotency key is still active. A cancel that lands first makes the result commit fail without an artifact. A duplicate result does not create a second Summary, Chat message, Relation, or tag operation.

## Capture, extraction, and reading spine

Capture accepts URL and local PDF import. Native file picker behavior stays `PROBE` until the packaged app drives it. The legacy automation socket could not drive the picker, so the baseline row is `UNMEASURED`.

HTML path:

1. Fetch with retrieval metadata recorded.
2. Run the Rust readability extractor.
3. Convert extracted HTML with `TextView.plain_text` to preserve paragraph boundaries.
4. Normalize Unicode form, remove disallowed controls, and preserve paragraph order.
5. Form typed blocks with half-open rune ranges, anchors, and block kinds.
6. Compute normalized hash and size.
7. Write blob files first, then the database rows in one transaction.

PDF path:

1. Use PDFium text pages.
2. Read `text_page.chars()` and filter to Unicode strings.
3. Normalize newlines.
4. Preserve page numbers on blocks.
5. Apply the same blob, hash, normalization, and block rules.

Do not use `readability-rs.text` or rectangle-bounded `page_text`. Both are rejected by the extraction comparison.

Failure codes preserve the current product states: `not_found`, `restricted`, `missing_body`, and extraction failure details. A failed item stays visible and retryable. A dead link and restricted page record no knowledge text. Long documents that exceed the context budget produce a Summary marked partial with coverage text.

Extraction quality uses corpus-derived gates. The two-page probe PDF was below the legacy 200-rune gate, so acceptance uses the baseline `pdfium-smoke.pdf` plus the full corpus. [measured with fixture caveat]

## Agent tasks and adapters

The task kinds are `summarize`, `chat`, and `discover_relations`. Defaults are stored per kind. Changing a default starts no task.

The spawn path is `PROBE`. Both live protocol harnesses passed with real Pi and fx child processes, but neither ran inside the packaged NSH app. Mixed in-app spawn was not run because it needs an `App.tsx` entry and `process.execute` capabilities in `nsh.json`. Pure Rust in-app spawn was not run because it needs `app.rs` and capability changes. Packaged spawn stays a hard gate before deleting any Go adapter.

Pi transport:

- Use an ephemeral child per task attempt.
- Gate on provider and model before prompt send. The target is `magpie/dgx-spark/Inkling-2-Mini`.
- Verify `get_state` and the assistant `message_end` both name the target.
- Only the text blocks in `message_end` become answer text. Thinking content is not answer text.
- `agent_settled` is the terminal signal. Prompt and abort responses are acknowledgements.
- Cancel uses protocol abort after prompt acknowledgement and still waits for settlement.
- Unknown lifecycle events or unsupported dispositions fail closed.

fx transport:

- Use one ephemeral process and ACP session per attempt.
- Select the target through `FX_PROVIDER=magpie` and `FX_MODEL=dgx-spark/Inkling-2-Mini`. Do not use the tested build's `--provider` flag path.
- Verify `session/new` and both `set_config_option` replies name the target.
- Send flat params with a `value` field. A nested `valueId` shape returns JSON-RPC error -32602.
- `session/prompt` stop reason is terminal. Cancel uses `session/cancel` and waits for the response.
- Local skill-discovery warning chunks are diagnostics. They never enter answer text or artifacts.
- Thought chunks are counted, never merged into answers.

Neither adapter rejects an unknown model by itself. The identity gate before prompt send is the only fail-closed point. No fallback model is allowed.

Output keeps the legacy `<final_json>` envelope. Parse the last complete envelope. Text outside it is diagnostics. Missing or invalid JSON fails the task without an artifact. The UI shows no envelope syntax, and stored records contain none.

Baseline decision for fx Summary and Chat through visible settings: fix as a named behavior change. The baseline row fails at a selection timeout. Reproducing a user-hit defect would not preserve product behavior. The replacement must pass a fresh real-app journey and record the change.

## Native UI foundations

Theme tokens are generated from `tools/design/tokens.mjs`. The native token table is derived from that generator, not from `DESIGN.md` prose. The UI inventory says the generated accent is `#5d6ad2`; the generator comment says `#5e6ad2`. Treat the exact hex as `unknown` until the generator output and rendered pixels are checked together. Do not hard-code either value in a component.

Semantic roles to preserve:

- `canvas`, `surface-panel`, `surface-raised`, `surface-overlay`, `sidebar`
- `fill-subtle`, `fill-hover`, `fill-selected`, `fill-active`
- `hairline`, `hairline-strong`, `ring`, `focus`
- `ink`, `ink-secondary`, `ink-muted`, `ink-subtle`
- `primary` and its hover, active, ink, tint, line, and on-primary roles
- `danger` and its line and tint roles
- `chart-focus`, `chart-context`, `chart-baseline`, `backdrop`, `shadow-color`

App-owned controls to build before feature pages:

`Icon`, `Button`, `IconButton`, `Input`, `Textarea`, `Field`, `Select`, `Menu`, `Popover`, `Tooltip`, `ContextMenu`, `Tabs` or segmented control, `Dialog`, `AlertDialog`, `Sheet`, `Toast`, `Separator`, `Badge`, `Surface`, `ListItem`, `Empty`, `Spinner`, sidebar and navigation rows, title bar, virtualized content lists, Reader text and selection controls, accessible charts, and the native macOS application menu.

These are internal components. Their NSH primitives come from generated `.nsh/types`. `virtual_list` exists in the measured 0.8.1 crate, not the guide's `list`.

Layout rules:

- Keep the 48 px title region, hidden system title bar, traffic-light inset, and sidebar vibrancy.
- Above 1120 px use a 216 px sidebar, fluid main region, and 344 px detail panel.
- At 1120 px and below hide inline detail and use a 344 px right overlay. This follows current code, not older `DESIGN.md` wording.
- Preserve separate sidebar, main, and detail scroll ownership.
- Wrap long titles, URLs, and mixed-language text. The corpus measured zero horizontal overflow.
- Preserve both Agent entry points: the shared detail panel and the standalone Agent page.
- Insights has no detail panel. Charts have no motion.

Motion tokens:

- 100 ms for hover, pressed, focus, and selection color or opacity.
- 160 ms for dialog and toast entrances, with 4 px rise and 0.98 scale.
- 240 ms available slow motion.
- 800 ms busy spinner.
- Reduced motion sets all durations to instant.
- No list waves, ambient motion, or sound.
- The current detail overlay changes transform without a declared transition. Preserve current behavior and record the missing transition as an open visual detail.

Accessibility:

- Every control has a role, name, and current state.
- Focus order follows sidebar, main, detail, dialogs, then overlays.
- Dialogs contain focus and return focus to the invoker on Escape.
- Charts expose an image role with aria labels and an equivalent data table.
- Keyboard actions use the same commands as pointer actions for capture, search, shortlist, archive, tag, and Agent tasks.
- The native menu carries the same commands and shortcuts as keyboard bindings.
- Packaged-app Accessibility Tree evidence is required for roles, names, state, and focus order.
- VoiceOver, keyboard-only Reader selection, offscreen focus containment, IME composition in chat, reduced-motion toggling, Copy and Regenerate buttons, and resized-window screenshots remain `UNMEASURED` until the packaged app drives them.
- Current selection rows use an inset accent line while the general NSH guide discourages leading-edge bars. Preserve the product visual language and record the exception.
- Current buttons use a pointer cursor. Test native behavior before changing control semantics.
- `--control-lg` is referenced by the progress menu but undefined. Do not propagate it.

Feature placement:

| Feature | Native placement | Durable state |
| --- | --- | --- |
| Capture | Command-N, toolbar, PDF file picker | `ContentItem`, `ContentVersion`, blobs |
| Reading | Reader pane and progress menu | `ContentItem`, `ReadingEvent` |
| Selections | Reader selection toolbar | `Passage`, `Highlight`, `Resource` |
| Notes | Notes view and detail region | `Note`, `NoteRevision`, `NoteLink` |
| Tags | Tag manager, card chips, Agent result panel | `Tag`, `TagAlias`, `TagAssignment`, `TagMerge`, `TagAudit` |
| Relations | Related region and detail panel | `Relation`, `RelationDismissal`, `RelationCitation` |
| Today | Main view with manual order and hide | `TodayOverride`, `ReadingRecommendation` |
| Timeline | Main view with acquisitions and completion history | `ReadingEvent`, `ContentItem` |
| Insights | Main view without detail panel | Projections from `store` |
| Agent | Detail panel and standalone Agent page | `AgentTask`, `ChatMessage`, `Summary`, relations, tag operations |
| Restart recovery | Bootstrap reconciliation | Task rows, blob cleanup, derived search rows |

## Verification seams

### Unit and contract checks

- Rust domain tests assert transitions, conflicts, quote location, rune offsets, relation direction, and idempotency.
- Rust store tests use scratch data directories and real SQLite. They cover versions 1 through 5, newer-version refusal, forced failure, rollback restoration, guarded rollback, citation quote mismatch, bounded reads, and second-open idempotency.
- `cargo check --all-targets` and `cargo test` run when Rust code is present.
- `nsh test` covers generated declarations, TSX view logic, command mapping, and DTO refresh.
- `tools/design/tokens.mjs --check` remains the token parity source until a native checker replaces it.

### Packaged app checks

- `nsh check`, `nsh build`, `nsh test`, and `nsh run` pass for the selected mode.
- A local debug `.app` is launched with `MAX_READER_DATA_DIR` pointing to a fresh scratch directory.
- The app driver replays the same operations as the legacy driver. Visible results and normalized SQLite facts match.
- Screenshots cover light and dark themes at the key widths, long titles, empty data, mixed language, and reduced motion.
- Accessibility Tree evidence captures roles, names, state, and focus order. Each screenshot set names the window size and theme.
- Performance reports use the same fixtures and production settings on both versions. Each report records samples, median and range, errors, work counts, and the measured limiter. No mode wins a performance claim when spread exceeds the effect or the limiter is unknown.
- No test uses real user data.

### Read-only SQLite comparison

Use SQLite `mode=ro`. Compare all user tables and semantic foreign keys. Normalize generated identifiers, timestamps, local fixture ports, and performance durations. Do not drop rows, citation offsets, version direction, provenance, or audit history to make a comparison pass. Run `foreign_key_check` and `integrity_check` on verification copies.

The table-driven comparator is measured at 18 behavior tests and an 82k-row self-compare. Legacy-to-NSH comparison is still pending. The native store earns compatibility only after that comparison passes on preserved databases.

### Real Agent checks

No protocol mock counts as acceptance. Use real Pi and fx processes with the target model. Acceptance covers:

- Identity gate and no fallback.
- Streaming answer visible before finish.
- No envelope syntax on screen or in stored records.
- Summary versions 1 and 2, Chinese claims, every claim cited, and citations opening exact slices.
- Chat turns with selection context consumed after submit.
- Coverage label only when output is partial.
- Cancellation writes no reply and no summary.
- Save Summary or Chat reply to Note only by user action.
- Restart mid-task marks `Failed` or `interrupted`, writes no artifact, starts no retry, and shows the correct panel wording.
- fx Summary and Chat through visible settings pass after the named behavior fix.
- fx bootstrap notices and thought chunks never enter artifacts.

### Evidence matrix

Every behavior matrix row ends as `PASS`, `FAIL`, or `BLOCKED` with evidence in the final commit. `NOT_MEASURED` and `NOT_IMPLEMENTED` never count as passes. Rows that are `FAIL` at baseline get a decision before migration: reproduce the behavior or name the behavior change. Rows that are `UNMEASURED` get a new baseline or packaged-app measurement before they gate a slice.

## Thin vertical slices

Each slice ends at a checked commit. Legacy code stays present for earlier slices only as a non-runtime reference. No slice introduces a permanent compatibility shim.

| Slice | Scope | Executable gate |
| --- | --- | --- |
| 0. Harness and scaffold | Generate `.nsh/types`, define token table, create scratch driver, replay comparator, freeze fixtures | `nsh test`, `cargo test`, comparator self-compare, one packaged empty launch with no corpus import |
| 1. Storage foundation | Open versions 1 through 5, backup, rollback, guarded writes, citation gate, bounded reads, reconciliation | Preserved databases open, newer version refused, forced failure restores backup, second open has no duplicates, read-only comparison passes |
| 2. Citation spine | Capture one real HTML article and one real PDF, finalize versions, form blocks, save one Passage, resolve one Agent citation | Normalized hashes, block kinds, rune ranges, block text, selection round trip, and citation text match legacy on the same fixtures |
| 3. Reading and Reader | Open, progress 5000 bps, finish, skim, reopen, archive and undo, detail layout, tokens, controls, local accessibility | Packaged journey and database facts match the matrix, light and dark screenshots at key widths, Accessibility Tree evidence for controls |
| 4. Agent runtime | Real Pi and fx spawn from packaged app, identity gate, streaming, cancel, failure, restart, Summary, Chat, envelope handling | 12 live cases with real child processes pass in-app, no envelope syntax or bootstrap notices stored, cancel and restart write no artifact |
| 5. Tags and Relations | Human and Agent tags, rename alias, merge, undo, supersession, delete proposal, directed relations with two-sided citations | Corpus and relations journeys pass, merge undo restores counts, dismissal is version-pair scoped, comparator sees identical provenance and audit rows |
| 6. Notes, projections, and views | Note revisions and links, Today order and hide, Library saved views, Timeline groups, Insights charts and tables | Existing journeys pass, chart roles and data tables present, no-detail Insight layout, keyboard-only paths measured |
| 7. Full acceptance | 20-item corpus twice, six anomalies, long PDF, native picker, all 1000-item budgets, performance, cold launch, memory, packaging | Every matrix row has `PASS`, `FAIL`, or `BLOCKED` with evidence. No legacy runtime appears in the package |

## Exact legacy deletion gates

Deletion is one commit wave per subsystem after its gate passes. Update all callers and tests to the native contract first. Then remove the legacy API. Do not keep a runtime fallback.

| Legacy subsystem | Exact gate before deletion |
| --- | --- |
| `internal/ingest`, `go-readability`, `go-pdfium`, extraction glue | Slice 7 passes the full 20-item corpus twice, six anomalies, long PDF, native PDF picker, normalized hashes, block kinds, rune ranges, page locators, and extraction timing with the same fixtures. The packaged app uses no Go extractor. |
| `internal/store`, `schema.go`, MyGo SQLite plugin, Go blob code | Slice 1 and Slice 7 pass preserved versions 1 through 5, backup and rollback, forced failure, second-open idempotency, guard rollback before commit, bounded reads, foreign key and integrity checks, and read-only comparison of all user tables. The packaged app uses only the Rust store. |
| `internal/domain` | Every behavior driven through the Rust API passes the behavior matrix, including reading, citations, revision conflicts, relation direction, merge undo, and task transitions. No Go caller remains. |
| `internal/agent`, `internal/agent/pi`, `internal/agent/acp`, Go context pack | Slice 4 passes packaged in-app spawn for Pi and fx, target identity, streaming, cancellation, failure, runtime identity, restart recovery, and no artifact on cancel. `nsh.json` capabilities are proven in the packaged app. No Go adapter remains. |
| `internal/app`, `internal/ipc`, generated MyGo client | All UI commands are native calls through the Rust command surface. Keyboard, menu, and pointer actions use the same commands. No MyGo-bound DTO service remains. |
| `frontend`, React dependencies, WebView host | Slice 3, 6, and 7 pass all packaged journeys, theme and motion checks, responsive pane checks, long and mixed-language text, keyboard focus, native Accessibility Tree evidence, chart data tables, and both Agent entry points. The package contains no WebView runtime. |
| `cmd/reader`, MyGo lifecycle and `mygo-runtime` | The packaged app starts, opens the correct `dataDir`, acquires the single instance lock, runs all journeys, and closes cleanly with no MyGo process or bundled runtime. |
| Node runtime scripts and sidecar entry points | Native token and verification tooling replace all runtime Node calls. A packaged launch proves no Node process is started. Build-only generators are labeled as build-only or ported before removal. |
| `scripts/reader-e2e` legacy driver | The native driver reproduces every required check and the replacement report replaces the baseline harness `FAIL` row. Do not reproduce the missing progress-50 harness defect. |

## Costs and rejected behavior changes

- Mixed mode carries a measured 18,193,440 byte package increase and 8,240 KiB median idle RSS increase over pure Rust. Accept these costs for UI fidelity and iteration speed.
- The bridge adds typed commands and DTO refresh work. Keep it thin. If DTO mirrors start deciding behavior, stop and move the decision into Rust.
- The baseline fx Summary and Chat selection timeout will be fixed as a named behavior change. This is not equivalence to the defect. It needs its own test and evidence row.
- The legacy harness missing progress-50 will not be reproduced. It is a harness defect, not product behavior.
- baseline rows marked `UNMEASURED` are not gated by inference. New measurement comes first.

## Unknowns and open probes

1. NSH in-app spawn of Pi and fx is unproven for both candidates. This blocks deletion of Go adapters.
2. Whether NSH spawn accepts an `env` option for the fx provider and model variables is unproven.
3. Native Reader text selection, keyboard-only selection, and citation navigation need packaged-app proof.
4. The native file picker for PDF import needs a manual or native-driver check.
5. The 100-page PDF extraction path has no fixture in this worktree.
6. Live public URL capture was not run at baseline.
7. VoiceOver, IME composition, reduced-motion toggle, Copy and Regenerate buttons, and resized-window breakpoints need real-app evidence.
8. Current chart grouping uses local-time weeks. Older design text says UTC. Verify the database result before encoding the NSH rule.
9. The accent hex differs between the UI inventory and the generator comment. Derive from generator output and rendered pixels.
10. Cross-implementation SQLite comparison is pending even though the table-driven comparator is measured.
11. Cold timing under load is inconclusive. No mode ranking uses it.
12. The full migration has no implementation yet. All slice gates are future evidence requirements.

## Rubric self-check

| Criterion | Score | Evidence and rationale |
| --- | --- | --- |
| 1. Domain fidelity | 5 | Typed IDs and records mirror schema version 5. State machines preserve reading direction, version immutability, relation direction, revisions, provenance, audit, and idempotency. Citation quote verification is inside the transaction. |
| 2. Single ownership | 5 | The ownership table assigns every durable state to one Rust owner. TSX owns only transient view state. Streaming buffers and DTO mirrors are explicitly not truth. |
| 3. Failure safety | 5 | Backup before migration, atomic restore, in-transaction guards, cancel race handling, interrupted task reconciliation, temp blob cleanup, and repeat convergence are specified and testable. |
| 4. Native product fidelity | 4 | Theme roles, controls, motion, responsive panes, accessibility, both Agent entry points, Insights, and extraction are covered. Score is not 5 because native Reader selection and several accessibility paths remain `UNMEASURED`. |
| 5. Verification leverage | 5 | Every slice has a packaged app check, real database comparison, and executable gate. Real Agent acceptance uses real child processes and the target model. |
| 6. Migration economy | 4 | The plan is one bridge, one store, seven slices, and deletion gates. Score is not 5 because mixed mode pays measured package and memory costs and needs a thin bridge. |

Total: 28 out of 30. The two deductions are named unknowns, not hidden assumptions.
