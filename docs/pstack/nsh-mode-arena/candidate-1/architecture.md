# Max native NSH architecture

Candidate 1. Author: mistral-vibe/deepseek-v4-1-flash-1017 at max.

Goal. Replace Go, MyGo, React WebView and the Node build step with one native NSH app that keeps the current macOS product, the schema 5 database, the blob layout, and the visual language. The smallest change that meets it is an evidence-based architecture, not production code. This file is the whole deliverable.

What this design is built on. The shared inputs in `../contract.md`, the nine-DB baseline in `../nsh-migration/baseline/matrix.md`, the domain and UI inventories, the 0.8.1 capability matrix, the mixed-versus-Rust probes in `../nsh-migration/mode-experiments/`, the live Pi and fx runs in `mode-experiments/live-protocol/report.md`, and the extraction parity record in `mode-experiments/extraction-comparison.md`. Every number below is copied from one of those files. Anything I could not measure is labelled unknown and carries the command that would settle it.

---

## 1. Selected mode, and what it costs

**Selected. TSX with Rust (mixed).** `App.tsx` is the entry, `ext/reader-core` is the app's Rust nshm registered through `#[native_module]`, and `nsh.json` declares `"dependencies": { "reader-core": { "path": "ext/reader-core" } }`. That is the mixed shape the NSH skill defines, and the probe in `.scratch/nsh-migration/mode-probes/mixed/` already runs it.

All domain truth, storage, extraction and Agent transport live in Rust in **both** remaining modes. The mode choice therefore does not decide domain fidelity. It decides the cost of the UI layer and the shape of the boundary that could duplicate truth. Those two are what the measurements speak to.

| Measured fact | Mixed | Pure Rust | Source |
| --- | --- | --- | --- |
| Package bytes | 51,962,339 | 33,768,899 | `mode-experiments/decision-table.md` |
| Idle RSS after one second, median | 112,416 KiB, range 103,968 to 118,096 | 104,176 KiB, range 97,424 to 107,552 | same |
| Cold process start, median | 3.111 s | 3.248 s | same, verdict inconclusive under load |
| UI and process source lines for the same fixture | 479 | 872 | same |
| Edit feedback | 55 ms measured hot update | no automatic restart observed within 120 s | same |
| Packaged journeys passed | 6, with screenshots and native AX evidence | 4, with native AX evidence and one window screenshot | same |
| Live Pi and fx protocol, 12 runs | 6 pass, 6 expected verdicts | 6 pass, 6 expected verdicts | `live-protocol/report.md` |
| HTML 1,411 chars, PDF 7,359 chars, legacy-equal | yes | yes | `extraction-comparison.md` |

That table reads three ways.

**Size is a cost, not the decision, and I have to state it plainly.** The legacy bundle is 33.66 MiB. Pure Rust lands at 33,768,899 bytes, which is the same size. Mixed lands at 51,962,339 bytes, about 16.7 MB more than what users run today and 18,193,440 bytes over pure Rust. The package budget is 250 MiB, so it fits with room, but calling a 51.96 MB bundle an improvement on a 33.66 MiB one would be false. Mixed pays roughly 16.7 MB of disk to save UI work.

**Memory does not favour either mode against the product.** Baseline idle RSS was 125,952 KiB. Both candidates sit below it, at 112,416 and 104,176 KiB. The 8,240 KiB gap is real and small next to the legacy figure.

**UI cost is where the modes actually differ.** Mixed measured 479 UI and process lines against 872 for the same fixture, a 45% reduction, with 55 ms edit feedback against no automatic restart observed in 120 s. This product has eight routes and ten shared components, and the visual inventory is detailed enough that every control needs deliberate styling. That is the largest remaining body of work, and it is the one number that separates the two candidates.

**The cost I accept.** A QuickJS VM ships in the bundle, and the bridge is a real boundary I have to design rather than a function call. Concretely, the embedded limits are a 2 s call budget, a 256 MB heap and 200,000 nodes. The corpus holds 20,429 `text_blocks`. No projection may cross the bridge whole. Paging is not an optimisation here, it is a constraint the mode imposes, and section 5.6 makes it structural.

**Rejected. Pure Rust.** Rejected on measured UI cost, not on source grounds, and the rejection is conditional. `decision-table.md` says to prefer pure Rust "if the first vertical slice proves native Reader text, selection, dialogs, and accessibility at the required fidelity". That condition has not been tested in either mode. Both modes carry the same unresolved Reader-selection risk, so the condition cannot yet discriminate, and until it does the tie-break is cost. I put the Reader first in the slice order precisely so the condition gets tested having paid for one screen rather than nine. Section 11 states the reopen gate and the exact evidence that would flip the decision.

**Rejected. Pure TSX.** No SQLite and no PDF module in the 0.8.1 standard catalog. A storage or parser sidecar violates the frame's runtime constraint and splits ownership of the schema. Excluded on source, and `nsh-capabilities.md` already records it.

**Rejected. Go as a migration helper, a Rust domain behind a local RPC, or a `sqlite3` CLI bridge.** Each leaves a second runtime or a second owner of the schema as a permitted fallback. The frame forbids it, and the deletion gates in section 11 would become unenforceable.

**Rejected. Dual-writing legacy and new stores during the port.** Two writers of one truth make rollback ambiguous and make the comparator's "before" side move under it.

**Recorded cost that no mode avoids.** Packaged cold start measured 3.111 s and 3.248 s against a 0.861 s legacy median. The build was under high load and the verdict is inconclusive, but if a quiet remeasure reproduces it, both candidates regress the product by roughly 2.3 s on launch. That is a decision for the operator, not something this design hides. It must be remeasured before any claim, and the existing `benchmark-launch` gate fails only above a 10 s median, which is too loose to catch this.

---

## 2. Layers and the one-owner rule

```
nsh.json                    mixed manifest: dataDir, capabilities, dependencies
App.tsx                     TSX entry, mounts the shell
src/shell.tsx               routes, panes, overlays, window chrome
src/views/                  today, inbox, library, reader, timeline, notes, insights, agent
src/ui/                     app-owned controls, theme accessors, motion tokens, Icon family
src/api/                    the typed client for the four bridge exports
ext/reader-core/src/lib.rs  #[native_module] and nothing else
  bridge/                   command and projection DTOs, invalidation, Callback plumbing
  domain/                   typed records, state machines, pure transitions
  store/                    DDL, migrations, guarded write plans, bounded reads, cursors
  blob/                     content-addressed store, temp and rename, reconcile
  ingest/                   canonical, fetch, html, pdf, quality, block formation
  agent/                    task machine, pi and fx transports, identity gate, parsers
  projection/               Today, Timeline, Insights, Library, Notes, Tags, Relations
```

**The boundary rule, and it is a lint not a paragraph.** `domain`, `store`, `blob`, `ingest`, `agent` and `projection` never import `nsh_core`. Only `bridge` and `lib.rs` do. A new `tools/verify/boundary_check.sh` greps the forbidden imports and exits non-zero. That keeps every domain type testable as ordinary Rust with no engine, which is what the NSH guide asks for and what makes `cargo test` a real gate.

### 2.1 The bridge is exactly four exports

| Export | Shape | Purpose |
| --- | --- | --- |
| `App.open(dir)` | `async fn(String) -> OpenReport` | Acquire the instance lock, migrate, reconcile, start workers. Idempotent. Reports what startup changed. |
| `App.snapshot(query)` | `async fn(Projection) -> Result<Snapshot, BridgeError>` | One bounded, already-ordered, already-paged projection. The only read path. |
| `App.execute(command)` | `async fn(Command) -> Result<Outcome, BridgeError>` | One use case. Returns `revision` plus an `Invalidation` set. The only write path. |
| `App.on_event(cb)` | `fn(Callback<Event>) -> Stop` | Startup progress, extraction completion, Agent frames and task transitions. |

Long work runs on `blocking(..)` or `background(..)` and returns a value, exactly as the probe's `ModeProbe.storage_probe` does. Signals are not `Send`, so the async wrapper writes the result on the engine thread.

### 2.2 One owner per state

The rule that makes the split unambiguous. **If a value survives a restart it belongs to Rust. If it dies with the window it belongs to TSX.** No exceptions, and the settings table decides the borderline cases rather than taste.

| State | Owner | Only writer |
| --- | --- | --- |
| `content_items`, `content_versions`, `text_blocks` | Rust store | `execute(Capture / RetryExtraction / FinalizeVersion)` |
| Reading state, completion, progress, archive, shortlist, plan, triage | Rust store | `execute(ReadingCommand)` through `domain::reading` |
| `reading_events` | Rust store | Same transaction as the state update, append-only |
| `passages`, `highlights`, selections | Rust store | `execute(SaveSelection)` |
| `notes`, `note_revisions`, `note_links` | Rust store | `execute(NoteCommand)` with `expected_revision` |
| `tags`, `tag_aliases`, `tag_assignments`, `tag_merges`, `tag_audit`, `tag_delete_proposals` | Rust store | `execute(TagCommand)` |
| `relations`, `relation_citations`, `relation_dismissals` | Rust store | `execute(RelationCommand)` |
| `saved_views`, `tag_pins`, `today_overrides`, `reading_recommendations`, `settings` | Rust store | `execute(ViewCommand / TodayCommand / RecommendationCommand / SettingCommand)` |
| `agent_tasks`, `agent_task_inputs`, `chat_messages`, `chat_citations`, `summaries`, `summary_claims`, `summary_citations` | Rust agent and store | `execute(AgentCommand)`, artifact and terminal state in one transaction |
| Live Agent frames and token deltas | Rust agent | `Callback::post` into `on_event` |
| Blob bytes | Rust blob store | `blob::put`, content-addressed |
| Projection results (item pages, Today queue, Timeline groups, Insights totals, note list, tag tree) | Rust `projection` | `snapshot(..)` only |
| Route, selected item, pane presentation, open overlay | TSX shell signal | user input |
| Draft URL, draft tag name, draft note body, chat draft | TSX per-component signal | user input, discarded on close |
| Scroll offsets, focus within a pane, hover | TSX element refs and native state | user input |
| One-shot toasts | TSX toast manager | the command result that raised them |

TSX never caches a domain record it can write back. Every projection response replaces the previous value whole. That is the structural answer to the mixed mode's stated risk, and section 2.3 is why it is cheap to keep.

### 2.3 Invalidation, not mirroring

`execute` returns `Outcome { revision: u64, invalidation: Invalidation, toast: Option<Toast> }`. `Invalidation` is a small typed set naming which projections changed, for example `InboxPage`, `ItemView(ContentId)`, `TodayQueue`, `Timeline`, `Insights`, `NoteList`, `TagTree`, `TaskView(TaskId)`. TSX bumps one `revision` signal and the affected views call `snapshot` again.

Rejected alternative. Returning the changed row and patching the TSX array in place. That creates a second copy of business truth that can drift, which is exactly the failure the criterion is asking about. The invalidation set is a pure function of the command and its prior state, so it is unit-testable in Rust with no database, and a test asserts that no command can return an invalidation while its plan wrote nothing.

Bounded, because the invalidation set can never name a whole-corpus projection. `snapshot` pages at 30 rows for lists and 201 rows maximum, so a burst of invalidations costs a bounded number of bounded queries.

---

## 3. Domain records

### 3.1 Identifiers

Sixteen newtypes, not `String`, each with the legacy prefix preserved because the prefix is stored in existing rows and appears in evidence files.

| Type | Prefix | Type | Prefix |
| --- | --- | --- | --- |
| `ContentId` | `ci_` | `RelationId` | `rl_` |
| `VersionId` | `cv_` | `NoteId` | `nt_` |
| `BlockId` | `tb_` | `TaskId` | `tk_` |
| `ResourceId` | `rs_` | `EventId` | `ev_` |
| `TagId` | `tg_` | `RecommendationId` | `rc_` |
| `TagMergeId` | `tm_` | `SavedViewId` | `sv_` |
| `AssignmentId` | `ta_` | `ProposalId` | `dp_` |
| `AuditId` | `au_` | `MessageId` | `msg_` |

New ids use the same prefix plus 26 base32 characters, matching `rand.Text()`'s shape so a normalizer that misses a fresh id fails loudly instead of silently comparing equal. Parsing happens once per row at the store boundary, and `parse_external(&str) -> Result<ContentId, ParseError>` is the only way in. `Type System Discipline` is the reason two `String` arguments that both mean "an id" are not allowed to swap.

### 3.2 Text, spans and citations

`RuneSpan { start: u32, end: u32 }`, half-open, `end > start`, indices into `&str` counted in **Unicode scalar values**. Go's `[]rune` also counts scalars, so Rust `chars()` is the exact equivalent and no grapheme conversion is allowed anywhere. Newlines are normalized to `\n` before hashing, which is what made the PDF comparison land on all 7,359 characters.

```rust
struct Citation { version: VersionId, block: BlockId, quote: String, span: RuneSpan, page: Option<u32> }

enum BlockKind { Paragraph, Heading, Quote, Code, ListItem }   // schema v5 CHECK
struct TextBlock { id: BlockId, version: VersionId, content: ContentId,
                   index: u32, span: RuneSpan, page: Option<u32>, anchor: String, kind: BlockKind }
```

`Citation::validate` keeps the legacy checks exactly. Non-empty version and block, non-empty quote, `end - start == quote.chars().count()`, page absent or greater than zero. The byte-content check that the legacy code does not do is added inside the write transaction in section 5.5.

`anchor` stays `"{prefix}-{index:04}-{sha256(text)[:4]}"` with the legacy prefixes `html` and `pdf`. It is stored data.

### 3.3 Content, versions, reading

```rust
struct ContentItem { id: ContentId, kind: ContentType, title: String, author: String,
                     source: String, canonical_url: String, current: VersionId,
                     reading: ReadingState, completion: Option<CompletionKind>,
                     progress_bps: u16, acquired_at: Timestamp,
                     last_opened_at: Option<Timestamp>, completed_at: Option<Timestamp>,
                     archived_at: Option<Timestamp>, triaged_at: Option<Timestamp>,
                     shortlisted_at: Option<Timestamp>, planned_for: Option<Timestamp>,
                     updated_at: Timestamp }

struct ContentVersion { id: VersionId, content: ContentId, ordinal: u32,
                        state: ExtractionState, original: BlobRef, normalized: BlobRef,
                        parser: String, sanitizer: String, retrieval: String,
                        failure: Option<Failure>, created_at: Timestamp,
                        finalized_at: Option<Timestamp> }
```

`CompletionKind` is a non-empty enum, so "finished with no completion kind" cannot be constructed in Rust. The three legacy SQL CHECKs that say the same thing stay in the DDL as the backstop for rows written before this code existed.

`ContentType` is `Blog`, `XPost`, `TechReport`, `Paper`. `ExtractionState` is `Pending`, `Succeeded`, `Failed(Failure)`, and `Failure` is a closed enum with the measured codes `not_found`, `restricted`, `missing_body`, `concatenated_text`, `encoding_failed`, `http_error`, `rate_limited`, `network_error`, `timeout`, `invalid_url`, `dialog_failed`, plus `no_version` for the projection-only case the IPC layer already synthesises. Codes are data, so a new one is a new variant and an exhaustiveness break, not a new string literal in three files.

### 3.4 Relations

```rust
struct RelationKey { from: ResourceId, to: ResourceId, kind: RelationKind,
                     from_version: VersionId, to_version: VersionId }
```

Never sorted. `related` and `contradicts` read directionally in the UI and the dismissal rule depends on the pair, so a sorted key would silently collapse `A related B` with `B related A`. The helper is named `canonical_key(&self) -> RelationKey` and returns `self`, with a comment saying it is deliberately the identity, so nobody "fixes" it later.

`RelationKind` is `Related`, `Extends`, `Contradicts`. `RelationStatus` is `Suggested`, `Pinned`, `Dismissed`. `Origin` is `Human` or `Agent`. Evidence holds one to two citations per side, which is the measured prompt contract.

### 3.5 Tags

`Tag { id, name, origin, created_at, merged_into: Option<TagId> }` where `merged_into` and `merged_at` are one value, so the pair cannot disagree. `TagMergePlan { merge, moved: Vec<Assignment>, duplicates: Vec<Assignment>, noop: bool }` is a pure function of the two tags, their current assignments, and the prior merge. Merge records `merge_id` and `merge_role` on every touched assignment, so undo restores the exact set rather than a count.

The Agent's tag vocabulary is a sealed set, `TagCreate`, `TagAssign`, `TagMerge`, `TagDeleteRequest`, with at most eight operations per answer and at most 300 runes of reason. Delete is a request, never an operation, and only `UserTagDeleteCommand { proposal_id }` resolves a proposal. That is the type-level form of "delete is a proposal until the user confirms".

### 3.6 Notes

`Note { id, resource, content, title, markdown, revision, created_at, updated_at }` and `NoteRevision { note, revision, parent_revision, title, markdown, origin, task, created_at }`.

`edit(note, expected_revision, ..) -> Result<NoteRevision, RevisionConflict>` where `RevisionConflict { note, expected, current, current_title, current_markdown }`. The conflict carries the current content because the legacy behaviour shows it instead of overwriting, and a bare error cannot.

### 3.7 Agent tasks and artifacts

```rust
enum TaskState { Queued, Running, Succeeded(ResourceId), Failed(TaskError), Cancelled }
```

One enum, no separate `result_resource` and `error_code` fields that can contradict the state. The store still persists the legacy columns and parses them back into this enum, failing closed on an unknown or inconsistent combination.

`TaskRequest { kind, agent, provider, model, language, idempotency_key, content }`, with `submit(active, latest, ..)` and `regenerate(active, latest, ..)` as the only constructors. `submit` reuses an active task with the same key and reuses a succeeded latest task, which is the measured idempotency behaviour. `regenerate` refuses while a task is active and links the new task to the latest through `parent_task_id`.

`RuntimeIdentity { provider, model, response_model }` carries no credentials and no base URL. The live-protocol runs proved both adapters echo a wrong model back at session setup, so this is the only fail-closed point and it must be checked before the prompt is sent.

### 3.8 Projections

Projections are read-only structs computed in Rust and never stored. `TodayQueue` returns Continue and Shortlist groups plus separate recommendations with `reason`, `status`, manual order from `today_overrides`, and the stale threshold from `settings`. `Timeline` returns acquisition totals, remaining, and week and day groups. `Insights` returns saved and finished totals plus the per-week series. `LibraryPage` returns the filtered, sorted, keyset-paged page and its total. None of them are in TSX beyond the last response.

---

## 4. State machines

Each machine is one enum and one transition function, and the SQL CHECKs re-state the same invariant for rows that predate this code.

| Machine | States and legal edges | Illegal by construction | Also in the DDL |
| --- | --- | --- | --- |
| Reading | `unread` to `reading` on Open. Finish moves to `finished` with read or skimmed. Reopen moves `finished` to `reading` and clears completion only. | a second Finish returns a state error, and completion cannot exist without a kind | `CHECK ((reading_state = 'finished') = (completion_kind <> ''))` |
| Reading history | append-only `open`, `progress`, `finish`, `reopen`, `archive`, `shortlist`, `plan`, `triage`, each snapshotting the post-command state | events are never updated or deleted | `reading_events.kind` CHECK |
| Extraction | `pending` to `succeeded` or `failed`, terminal per version | a succeeded version cannot gain a failure, and a failed version cannot produce blocks | `extraction_state` CHECK |
| Capture identity | one canonical item per canonical URL plus aliases, and a repeated capture is a duplicate | a duplicate never creates a second item or a second version | alias lookup, no CHECK |
| Agent task | `queued` to `running`, `cancelled` or `failed`. `running` to `succeeded`, `failed` or `cancelled`. | terminal states absorb, and one active task per idempotency key | `agent_tasks_active_key` partial unique index |
| Restart reconciliation | `running` to `failed(interrupted)` at startup only | never yields an artifact and never retries automatically | reconciliation query is state-filtered |
| Relation | `suggested` to `pinned` or `dismissed`, and `pinned` absorbs further pins | dismissal records the directed five-tuple so a later version pair can suggest again | `relations.status` CHECK |
| Tag | `active` to `merged` on merge. Undo clears `merged_into` only when the merge is neither undone nor superseded. | a merged tag cannot be a merge target, and a tag cannot merge into itself | `tags_active_name` partial unique index |
| Tag deletion | `open` to `resolved` by a user command only | an Agent answer cannot resolve a proposal | `tag_delete_proposals` unique `(task_id, tag_id)` |
| Recommendation | `suggested` to `dismissed` | dismissal is idempotent | `reading_recommendations.status` CHECK |
| Note revision | `revision` to `revision + 1` under `expected_revision` | a stale expected revision returns the conflict with current content | `CHECK (revision >= 1)` |
| Version ordinal | `ordinal` to `ordinal + 1` per content | two versions cannot share an ordinal | `UNIQUE (content_id, ordinal)` |

`Model the Domain` is the reason for one enum per machine instead of the legacy pattern of a string state plus independent nullable timestamps. The second field that must stay in sync with the first is exactly what the principle calls out, and `CompletionKind` plus `completed_at` plus `reading_state` is three fields holding one fact.

---

## 5. Storage, schema and blobs

### 5.1 Location and single instance

`nsh.json` sets `"dataDir": "${homeDir}/Library/Application Support/Max Reader"`, which is the placeholder and resolution rule the shared data contract prescribes, so the new app opens the legacy directory rather than a new one under `com.max.reader`. `MAX_READER_DATA_DIR` stays the isolated-run override. Rust resolves the override first and falls back to `nsh_core::data_dir()`, which returns the configured `dataDir`.

Unknown, and it is the first thing the scaffold must prove. The `${homeDir}` placeholder is prescribed by `../nsh-migration/data-contract.md` against `nsh_engine::resolve_data_dir`, but this worktree has no `nsh.json` yet, and the probe used an absolute path. The scaffold renames a scratch copy and asserts the resolved value before anything writes.

Single instance. The legacy app used a framework lock. NSH 0.8.1 has no single-instance primitive I can name without guessing, so the app owns one. `data/.lock` is created with `O_CREAT | O_EXCL` and holds `{pid, start_time, dir}` for the process lifetime, the same identity triple the existing verification driver already uses to refuse a reused pid. A lock whose pid is dead or whose start time does not match is stale and is replaced. That is the app-owned, testable form of "one writer per data directory", and it is needed because the baseline has no concurrent-process test at all.

### 5.2 Open sequence

Every step fails closed. A failure leaves the database as it was and reports a code the UI can render.

1. Acquire the instance lock and assert the resolved directory equals the intended path.
2. If `max(schema_migrations.version) < 5`, copy `reader.db` to `reader.db.rollback-v5-<unix_ms>` in the same directory with mode 0600, preserving the source mode. Open the copy read-only and require `PRAGMA integrity_check` to return `ok` and its `schema_migrations` maximum to equal the source's. Any failure stops before a write.
3. Open the database with `PRAGMA foreign_keys = ON` and assert the pragma reads 1. If `max(version) > 5`, refuse with `SchemaTooNew` and close. Never migrate down.
4. Apply each missing migration in one transaction that also inserts its `schema_migrations` row. Re-run the legacy DDL verbatim, including the 39 tables, the partial indexes, `search_chunks` with `tokenize='porter unicode61'`, and the default `journal_mode = delete`. Never switch to WAL, which adds files to the layout contract and changes crash semantics for no measured gain.
5. Run `PRAGMA foreign_key_check` and `PRAGMA integrity_check`. Roll the whole batch back on any mismatch.
6. Reconcile. `running` tasks to `failed(interrupted)`, `blobs/tmp` swept, unreferenced blobs removed against a bounded cursor walk of `original_hash` and `normalized_hash`, `pending` versions requeued onto the extraction queue, FTS rows rebuilt only for versions whose `search_chunks` count disagrees with their block count.
7. Keep the rollback copy until all of 3 to 6 pass. Delete it only after the first successful `snapshot` on the migrated database, and record the path in the evidence file.

### 5.3 Rollback and idempotency

Rollback closes the connection and renames the verified rollback copy over `reader.db` after fsyncing the directory. Because the copy was verified before any write, restore needs no interpretation of what failed.

Idempotency is per step, not per run, and `Make Operations Idempotent` is the reason. Each step reads current state and applies only the difference. A second attempt after a crash at any point converges. Migration rows are keyed by version, so a replay inserts nothing. Reconciliation is state-filtered, so a second sweep interrupts nothing. Blob puts are content-addressed, so a re-put is a rename onto an existing path. The requeue enqueues version ids derived from `extraction_state = 'pending'`, not from what the previous attempt intended.

Required tests, and the baseline has none of them today. Open a copy of a real version 1, 2, 3 and 4 database and reach 5. Refuse a version 6 database. Force a failure inside migration 4 and assert the rollback copy still opens in the legacy readers used for the baseline. Run the whole open twice and assert both attempts produce the same normalized dump and no duplicate `schema_migrations` rows.

### 5.4 Guarded writes inside the transaction

**This is the baseline defect this design exists to remove.** `internal/store/store.go` checks guarded row counts after `Store.Write`'s `Transaction` returns, so a mismatch is reported after the batch is durable, and `internal/store/guard_test.go` only asserts that an error came back. The new store checks inside.

```rust
struct Stmt { sql: &'static str, args: Vec<Value>, guard: Guard }
enum Guard { Any, Exactly(usize) }

fn write<T>(&self, name: &'static str, plan: impl FnOnce(&Tx) -> Result<(Vec<Stmt>, T), DomainError>)
    -> Result<T, StoreError>
```

The sequence is fixed. Take the store mutex, `BEGIN IMMEDIATE`, run `plan` against a `Tx` reader that refuses any SQL containing `LIMIT`, execute each statement in order, compare `changes()` against its guard after each one, and on the first mismatch return `StoreError::Conflict { statement }` and let the transaction roll back. Commit only after the last guard matches. A plan that returns no statements writes nothing and returns its value.

Three rejected shapes, named because each is a real proposal someone will make.

- Check the counts after commit. That is the defect, one line above.
- Rely on the `WHERE` predicate alone with no count check. A zero-row `UPDATE` is silent and the batch commits half-applied.
- Compensate after a failure with a second batch. That trades one durable wrong state for two.

`BEGIN IMMEDIATE` also fixes the second half of the legacy single-writer story. The legacy mutex serialised planning and batching inside one process, and the domain inventory records that no concurrent-process test exists. The new store keeps the mutex for the in-process case and adds the lock file for the inter-process case, and the new concurrency test drives two processes at one database and asserts one conflict rather than a corrupt state.

Every guarded statement keeps the same predicate as the legacy one. Examples that must survive verbatim in meaning: a reading-state update matching on the prior `updated_at_ms` and prior `reading_state`, a note update matching `expected_revision`, a relation status change matching the prior status, a tag merge matching `merged_into_tag_id IS NULL AND canonical_name = ?`, a merge undo matching `undone_at_ms IS NULL AND superseded_at_ms IS NULL`, an Agent settlement matching `state = 'running'`.

### 5.5 Citation verification inside the transaction

The gap the domain inventory names. The legacy store checks citation ownership, range and page, and the Agent parser locates the quote earlier, so a direct write can store a citation whose quote does not match the normalized text.

The check runs in two parts, and the split is deliberate so the transaction stays short.

Before the transaction, for each citation in the artifact, resolve `version -> normalized_hash` and read the blob. Hash-addressed bytes and a finalized version row are both immutable, so nothing observed here can change underneath the transaction.

Inside the transaction, in this order, and only after all of them pass are the artifact statements issued.

1. `text_block.version_id == citation.version` and `text_block.content_id == artifact.content`.
2. `block.span` contains `citation.span`, and `block.span.end <= normalized_char_count`.
3. `normalized[span] == citation.quote`, compared on chars.
4. `citation.span.end - citation.span.start == citation.quote.chars().count()`.
5. `citation.page` is absent, or equals the owning block's page.

A failure is `StoreError::CitationMismatch { block, span, expected_len, actual_len }` and the transaction rolls back. `Prove It Works` is the reason this sits in the same unit of work as the insert rather than in a parser that a later caller can bypass. The guard is only worth having where every writer must pass it, and the store is the only writer.

The same rule covers block insertion. `text_blocks.end_char <= char_count(normalized)` for every block of the version, blocks half-open and non-overlapping in index order, and the union of spans equals the normalized text, all checked before the finalize commit. The baseline has no such test.

### 5.6 Bounded queries

Unchanged from the legacy contract, because it is what keeps a 20,429-block corpus and a 1,000-item library honest.

Every read is at most 201 rows. The reader refuses caller SQL containing `LIMIT` and applies its own `LIMIT n + 1`. List pages use keyset cursors, encoded as the legacy base64url `{n,s}` payload so any cursor captured in existing evidence still decodes. A page size above 200 is an error, not a clamp.

This is also what makes the mixed boundary safe. `snapshot(LibraryPage { cursor, size: 30 })` returns 30 rows. `snapshot(ReaderBlocks { version, cursor, size: 120 })` returns 120 blocks. Nothing crosses the bridge at corpus scale, so the QuickJS node and heap limits are never approached by data, only by view nodes.

### 5.7 Blobs

`blobs/sha256/<first two hex>/<remaining 62>`, mode 0600 in directories at 0700, `blobs/tmp` for partials. `put(reader)` streams into a temp file while hashing, fsyncs, closes, and renames onto the final path, so a half-written blob is never visible and a repeated put is a rename onto an existing name. `original_hash`, `original_size`, `original_media_type`, `normalized_hash`, `normalized_size` and `normalized_media_type` stay on `content_versions`, exactly as schema 1 defines them.

No backup copy of blobs is taken, and the reason is the layout. Content-addressed bytes are immutable and shared, so a rollback copy of them would be a copy of everything for no recovery value. Only `blobs/tmp` is swept, and only files older than the open sequence's own start.

---

## 6. Extraction

Parity is measured for one HTML fixture and one PDF fixture at 1,411 and 7,359 characters. Everything else here is inherited behaviour that S1 and S4 must re-measure.

### 6.1 Canonical identity

`canonicalize(raw) -> Canonical { url, fetch_url, aliases, kind, source }`, a pure function with the legacy rules verbatim. Reject an empty URL, anything over 4,096 characters, a non-`http(s)` scheme, a missing host, and embedded credentials. Strip the fragment. Lowercase and trim the host, drop a trailing dot, drop `:80` and `:443`, strip `www.`, fold `twitter.com`, `mobile.twitter.com` and `mobile.x.com` to `x.com`. Normalize the path, keeping `/` and removing any other trailing slash. Delete the 26 named tracking parameters and every other `utm_` key, then sort the remaining keys so the query string is stable. On `x.com` also drop `s` and `t`. Add the alternate-slash alias and the `twitter.com` and `www.twitter.com` aliases. Collapse `arxiv.org/abs|pdf/<id>[vN]` to `https://arxiv.org/abs/<id>` and record all four forms as aliases. Infer the type from host and path with the legacy ranges, including the arXiv and DOI paper set and the NIST, OWASP, MCP and ACP tech-report set. Map the display source for X, arXiv, NIST, MCP and ACP, otherwise the host without `www.`.

The alias table is the dedupe mechanism. Capture resolves any alias to an existing version before creating anything, which is what makes the corpus's second import a no-op and what makes a redirect land on the canonical item.

### 6.2 Fetch

Stays in Rust, with its own client, and this is a deliberate exception to using NSH's `fetch`. The legacy contract is a custom user agent `MaxReader/0.1 (local personal reader)`, a 30 s timeout, at most 10 redirects, a 32 MiB body cap enforced while reading, and a status-to-code map where 401, 402 and 403 become `restricted`, 404 and 410 become `not_found`, 429 becomes `rate_limited`, and every other status at or above 400 becomes `http_error` with no partial body stored. NSH's `fetch` returns the whole body as text with no user agent and no read-time cap, so using it would change what servers return and would move the 32 MiB guard to after the allocation. A blocking client crate on `blocking(..)` keeps all five behaviours. The guide's warning about `reqwest` applies to code that also targets the web, and this app targets macOS only.

### 6.3 HTML

`readability-rs` 0.5 for the article container, then NSH `TextView` plain-text rendering for the normalized text. That pairing is the measured result. `readability-rs.text()` alone returned 1,477 characters and dropped the paragraph breaks, and `TextView.plain_text` on the extracted HTML restored all three paragraphs and matched the legacy text exactly. Sanitization keeps the legacy allowlist and strips scripts, frames, forms, event handlers and style blocks before storage.

In mixed mode the `TextView` call lives in Rust because the extraction pipeline is Rust. The `nsh_core` import stays out of `ingest` and enters through one small trait in `bridge`, so the boundary lint in section 2 still holds.

### 6.4 PDF

`pdfium-embed` 0.1.1 with `pdfium-render` pinned at `=0.9.3`. Read `text_page.chars()` and filter-map `unicode_string` rather than using a bounded page rectangle, because the rectangle excluded text past the page edge and truncated the smoke document to 4,918 bytes. Join pages in order with a blank line so page locators survive. Newline normalization to `\n` before hashing is what produced the 7,359-character match.

Two unknowns stay open. The 100-page extraction and its timing has no fixture in this worktree, and the baseline PDF was a generated single page. S4 is blocked until a real multi-page fixture baseline exists.

### 6.5 Quality gate and failure codes

`check_quality(text, kind) -> Option<Failure>`, unchanged. Minimum 200 runes and 30 words, or 40 runes and 5 words for an X post, with the CJK word estimate of runes divided by three when Han, Hiragana, Katakana or Hangul outweigh the letters. `concatenated_text` when a letter run exceeds 120 or when more than 1,000 letters have fewer than one space per 50. `encoding_failed` when the replacement character exceeds 2% of the text. `missing_body` otherwise.

Failure honesty is a first-class rule and the matrix has five measured rows behind it. A dead, restricted or body-less capture records its code and stores no knowledge text, exposes no Reader body, and cannot produce a Summary, Chat or Relation. The projection enforces it rather than the UI.

### 6.6 Blocks and offsets

Block formation is a pure function of the normalized text. Half-open spans, non-overlapping, `index` in document order, `kind` from the sanitized element, `page` for PDF, `anchor` from the text hash. Citation resolution depends on this being deterministic across runs, so it is a golden test. The corpus's 20,429 blocks must produce byte-identical spans, kinds and anchors from the same normalized text on both the legacy and the new path. That comparison is the sharpest test in the migration, because it fails on any rune-counting, normalization or sanitizer difference.

---

## 7. Feature surfaces

Each row is one command or one projection. The "measured baseline" column is the matrix row that gates it.

| Surface | Command or projection | Invariants that must hold | Measured baseline |
| --- | --- | --- | --- |
| Capture URL | `execute(CaptureUrl { url, kind })` | Canonicalize, alias-resolve, fetch, extract, quality gate, finalize version, enqueue blocks, return `Duplicate` when an alias matched | capture-inbox, corpus second import |
| Capture PDF | `execute(ImportPdf { path })` plus the native picker | Same pipeline with page locators and the PDF quality gate | pdfium checks, fixture caveat |
| Retry extraction | `execute(RetryExtraction { content })` | Only from `failed`, new attempt on the same version, no second item | capture-inbox 04 |
| Reading controls | `execute(ReadingCommand)` for open, progress, finish, reopen, archive, shortlist, plan and triage | Every command writes the state update and its `reading_events` snapshot in one guarded batch | reader-controls |
| Reader blocks | `snapshot(ReaderBlocks { version, cursor })` | Blocks in index order, spans unchanged, `kind` preserved, 120 per page | reader-controls, corpus |
| Selections | `execute(SaveSelection { version, block, span, intent })` | `intent` is a passage, a highlight, or a note from a selection. The span is validated against the block, and the resource row plus its typed link are one batch. | notes-selections |
| Notes | `execute(NoteCommand)` for create, edit and link | Edit carries `expected_revision`. Revision is monotonic, a stale edit returns current content, and links carry the citation needed to reopen the passage. | notes-selections, bl2-notes |
| Tags | `execute(TagCommand)` for create, assign, rename, merge, undo merge, propose delete, confirm delete | Human rename keeps the id and adds an alias. Merge records moved and duplicate roles. Undo restores the exact set. Agent delete is a proposal until confirmed. | corpus human-tag, relations pi and fx |
| Relations | `execute(RelationCommand)` plus `snapshot(RelationCards)` | Both sides cited, direction preserved, dismissal per directed version pair, a later version may suggest again, counts follow reading commands | relations pi and fx |
| Today | `snapshot(TodayQueue)` plus `execute(TodayCommand)` | Continue and Shortlist sources, manual order from `today_overrides`, hidden stays hidden across restart, recommendations separate and dismissable, works with zero Agent tasks | today-queue, corpus today-without-agent |
| Timeline | `snapshot(Timeline)` | Acquisition totals, remaining, week and day groups, completion history after reopen | corpus timeline, seeded counts |
| Insights | `snapshot(Insights)` | Saved and finished totals equal to the service, chart accessible name, equivalent data table, no detail pane | corpus insights |
| Library | `snapshot(LibraryPage { filter, sort, cursor })` | Type, reading-state and tag filters, newest and oldest keyset sort, page size 30, saved views save, apply, pin and delete | library-views, seeded perf |
| Agent summary | `execute(Summarize)` and `execute(Regenerate)` | Disclosure gate before the first run, version 1 then 2 onward, every claim cited, partial coverage label, save to Note only by user action | both pi runs |
| Agent chat | `execute(Chat { question, selection? })` | Selection context consumed after submit, streaming text visible before finish, no envelope syntax on screen or stored, cancel writes no reply | both pi runs |
| Agent tags | `execute(ApplyAgentTagOperations)` | At most eight operations, provenance and task id recorded, repeated application is idempotent | bl-relations-pi and fx |
| Restart recovery | startup reconciliation | `running` to `failed(interrupted)`, no artifact, no automatic retry, panel says interrupted rather than failed | restart evidence 15/15 |
| Settings | `execute(SettingCommand)` | Changing a default agent starts no task, and the disclosure gate persists after first acceptance | both pi runs, corpus theme |

---

## 8. Agent runtime

### 8.1 Process ownership

Both transports are Rust. Pi is spawned the way the legacy adapter spawns it, and fx with `FX_PROVIDER` and `FX_MODEL`, because the production comment in `internal/agent/acp` records that this build fails `session/new` when the provider arrives through the flag. Frames are read on a worker thread, parsed into typed events, and posted to TSX.

Three reasons the transport is not in TSX, in order of weight.

1. Identity and settlement must be checked in the same unit of work that commits the artifact. That work is the store transaction, which is Rust.
2. `process.spawn` in TSX needs `capabilities.process.execute`, and its child environment is filtered by capabilities. The `FX_PROVIDER` and `FX_MODEL` variables surviving that filter is unproven, and the live-protocol report names it as an open gap. Rust's own code is not sandboxed for this.
3. Cancellation has to reach `SIGTERM` and then settlement has to be written. Keeping both in one language avoids a cross-VM cancel race, which is a class of bug the baseline's 15-of-15 restart evidence does not cover.

Unknown. Whether a packaged NSH macOS app may spawn `/usr/local/bin/pi` and the fx binary is unproven for both modes. S5 begins by proving it on the packaged bundle, with the child's own `--version` output in the evidence file.

### 8.2 Identity gate

Before any prompt is sent, read the runtime identity from the transport. Pi reports it in `get_state` and again on the assistant `message_end`. fx reports it on `session/new` and on both `set_config_option` replies, which take flat params with a `value` field; a nested `valueId` shape returns JSON-RPC `-32602`. If provider or model does not equal the requested pair, the run closes with `failclosed`, records `promptSent: false`, and writes no artifact.

The gate is not defensive padding. Both adapters were measured to accept an unknown model, echo it back, and proceed. Pi prints a warning and carries on with a custom id. The gate is the only point where a wrong model stops the run, so it is the load-bearing check.

For streaming, keep only text blocks. Pi puts thinking content inside `message_end` content blocks and streams many `message_update` frames, and fx streams thought chunks separately. Merging either into the answer text would put envelope syntax on screen and into stored artifacts, which the matrix measures as a failure.

### 8.3 Streaming to TSX

`Callback::post` from the agent thread into `on_event`, with `Stop` returned so a closed view unsubscribes. Frames are `AgentEvent { task, kind }` where kind is one of started, delta, first-result, or settled. TSX appends deltas to a signal and renders with the app's markdown surface. Deltas are never written to the database; the artifact is written once, at settlement, from the accumulated buffer in Rust.

`first-result` uses the adapter's own definition and is never compared across adapters. Pi's first result is the first text delta after thinking at about 2.3 to 2.4 s. fx's is the first message chunk at about 47 to 49 ms, and that chunk is a local skill-discovery warning, not model output. Both numbers are real, they measure different events, and the report says outright not to compare them as speed. The design keeps them in separate columns for that reason.

### 8.4 Cancellation, failure, restart

Cancel closes stdin, sends the adapter's cancel, waits for the child, and only then settles. Pi settles with `aborted: true` and an assistant `stopReason: aborted`. fx settles with `stopReason: cancelled`. Neither writes a reply or a summary.

A non-zero exit or an unparsable frame settles `failed(code, message)` with no artifact. A provider that never answers settles `failed(timeout)` at the task budget, which is 120 s for Summary and Chat and 240 s for Relations.

Restart is the startup reconciliation in section 5.2 step 6. `running` becomes `failed("interrupted")`, the artifact set is unchanged, nothing retries, and the panel text is "Interrupted when Max quit" rather than "Failed". That distinction is a measured UI behaviour, not a wording preference.

---

## 9. Native UI foundations

Built before the first screen, because `Foundational Thinking` puts scaffold ahead of features and because the NSH guide makes the app's `ui` layer a precondition rather than a nice-to-have.

### 9.1 Theme tokens

One generator, two outputs. `tools/design/tokens.mjs` already produces `frontend/src/tokens.css`. Extend it to also emit `theme.json` for NSH and a typed token module in `src/ui` with one accessor per token. Same source, so parity is a diff, not a review.

Role mapping:

| Legacy token | NSH role |
| --- | --- |
| canvas, surface, raised | `background`, `card`, `popover` |
| ink, ink-muted, ink-faint | `foreground`, `muted_foreground`, `card_foreground` |
| accent, accent-ink | `primary`, `primary_foreground` |
| wash, wash-strong | `accent`, `accent_foreground` |
| line, line-strong | `border`, `input` |
| focus-ring | `ring` |
| danger | `destructive` |
| muted | `muted`, `secondary` |
| chart-1..5 | `chart_1` to `chart_5` |
| sidebar, sidebar-ink | `sidebar` family |

Everything without a role becomes a custom `cssVars` entry read through `theme().color(..)` or `theme().number(..)`, wrapped in exactly one accessor per token in `src/ui/theme`. The inventory's recorded accent `#5d6ad2` comes from the generator, not from `DESIGN.md`'s approximate value, so the generator stays the authority.

Radii are four custom tokens, not one, because the product uses 4px tags, 6px controls, 8px cards and panels, and 12px dialogs. `theme().radius` is a single value and cannot carry that.

Rejected. Porting `tokens.css` into presentation code as raw CSS variables. NSH's theme file is the mechanism, and a second styling path is exactly the fork that makes a visual diff unfalsifiable later. Also rejected, and recorded as intentional divergence, the undefined `--control-lg` the current progress menu references. A broken declaration is not behaviour to preserve.

### 9.2 App-owned controls

`src/ui` wraps each `nsh/base` control once with the app's look, and features import only from `src/ui`. The set, from the UI inventory, is `Icon`, `Button`, `IconButton`, `Input`, `Textarea`, `Field`, `Select`, `Menu`, `Popover`, `Tooltip`, `ContextMenu`, `Tabs` as a segmented control, `Dialog`, `AlertDialog`, `Sheet`, `Toast`, `Separator`, `Badge`, `Surface`, `ListItem`, `Empty`, `Spinner`, plus a sidebar row, a title bar, a virtualized item list, a Reader block surface with its selection toolbar, and the Insights chart.

Rules that make this a boundary rather than a convention. No control takes a colour or a radius; it takes `variant`, `size`, state and slots. A missing look becomes a new variant in `src/ui` before it is used. Every icon is SVG from one family through `ui/Icon`, never a glyph, so the current typed arrow, chevron, close and menu characters get native replacements without changing their commands.

**Charts are app-owned.** The Insights view needs a keyboard pick, a crosshair, a live region, Escape to clear the pick, an accessible name, and an equivalent data table with 17 rows that the matrix already measures. `nsh/base/plot`'s accessibility surface is unproven and the behaviour is product-specific, so `ui/chart` is built from `view` and `svg` with an image role and an accessible label, a focusable pick with key handling for arrows and Escape, and a paired `data_table`. One detail stays unknown. The current chart groups by local-time week while older design text says UTC, so the projection must be read off the current database before the rule is encoded.

### 9.3 Motion tokens, and one inventory per screen

Durations, easings, distances and scales live beside the theme, from the recorded inventory.

| Change | Duration | Tool |
| --- | --- | --- |
| hover, pressed, focus, selection | 100 ms colour and opacity | native `hover`, `active` and `focus` states, CSS transition in TSX |
| capture and tag dialogs | 160 ms, 4 px rise, 0.98 scale | `AnimatedValue` or a CSS transition on the dialog layer |
| toast and selection toolbar | 160 ms and 100 ms entrance | `AnimatedValue` or a CSS transition |
| busy indicator | 800 ms spinner | `Spinner` with a static variant under reduced motion |
| detail overlay | transform, currently undeclared | declared 160 ms, recorded as a small intentional improvement |
| sidebar, progress menu, disclosures | instant today | keep instant, do not add motion |
| charts | none | none |

Reduced motion makes every row instant, driven by the engine's reduce-motion environment rather than a media query alone, and asserted with `open({ reducedMotion: true })` in TSX and `Environment { reduce_motion: true, .. }` in Rust.

Three bans, from the inventory. No list waves, no ambient motion, no sound. And the guide's own rule, every screen gets a written motion inventory in `DESIGN.md` before its code and a verified line per row in the running app after.

`AnimatedValue` and native state styles, not a signal written per frame. The chart has no motion.

### 9.4 Responsive panes and scroll ownership

| Width | Layout |
| --- | --- |
| above 1,120 | 216 px sidebar, fluid main, 344 px inline detail |
| 1,120 and below | sidebar and main, detail becomes a 344 px right overlay with `role="dialog"` and `aria-modal` |
| 860 and 760 | unmeasured at baseline, no rule encoded until a resized-window baseline exists |

The 1,120 boundary is measured. The probe read three panes at 1,120 and two at 1,119 in both modes. The 860 and 760 rules exist only as CSS reads, so they are `UNMEASURED` and the new app must not invent behaviour for them.

Three independent scroll owners, sidebar, main and detail. Switching widths must not remount the whole shell, because that would drop the open item, the sidebar scroll offset and the Reader position. The presentation swap is `.style_when` or a `when` region that wraps only the detail placement, with the shell's own state held above it in signals. The guide warns that reading a platform or width condition around the whole shell remakes it, so the width check is a `computed` feeding the smallest region possible.

Long titles, URLs and mixed-language text wrap. The corpus measured zero horizontal overflow with a Chinese note and an English UI, so the wrapping rule is a gate rather than a preference.

One visual exception is preserved deliberately. Current selection rows use an inset accent line even though the general NSH design guidance discourages leading-edge selection bars. The product's own visual language wins, and the exception is recorded in `DESIGN.md` with its reason.

### 9.5 Window chrome

Target. 48 px title region, hidden system title bar, traffic lights inset at 18,18, sidebar vibrancy, and a 1,320 by 880 default with a 960 by 640 minimum.

Unknown, and it is the second-riskiest UI item. The probes used default window chrome, so none of it is proven in 0.8.1. Slice 2 probes the `nsh/desktop` window options and the Rust desktop title-bar API from the element docs before committing, and names the fallback explicitly. If the inset and vibrancy cannot be reproduced, the app ships the system title bar, and that is a visual change requiring operator approval rather than a silent drift.

### 9.6 Accessibility

Required per control, not per screen. Every action reachable by keyboard with a visible focus ring, every control with a role and a name, every dialog closing on Escape and returning focus to its trigger, overlays containing focus, and the sidebar's `aria-expanded` becoming the native expanded state on its toggle.

Specific carry-overs from the measured baseline. Chart accessible names and the 17-row equivalent table. `aria-current="page"` on the active navigation row. The detail overlay's dialog role below 1,120.

Named, and open until measured. VoiceOver journey, keyboard-only Reader selection, offscreen focus containment, IME composition for pinyin in the chat input, and the Copy and Regenerate answer buttons, which the legacy driver never clicked. `A screen-reader gap remains open until it is measured` is in the frame, so these are recorded as gaps rather than assumed.

---

## 10. Verification

Three layers, each on the real artifact, because `Prove It Works` rejects a proxy and the frame's definition of done names the packaged app, a real database and real Agent processes.

### 10.1 Layer 1, `cargo test` and `nsh test`

`cargo test` for the crate, because the domain is pure Rust with no engine and the store runs against real database copies. `nsh test` runs it and then the `*.test.tsx` files. `nsh test --target macos` runs the same files on the real macOS host with real input at the views the selectors name, and is where screenshots come from.

What each covers.

- Domain and store. Golden migration from copies of real version 1 to 4 databases, refusal above 5, forced-failure rollback, double-open idempotency, guard mismatch rollback with sibling statements, citation mismatch rollback, block span coverage, bounded reads, two-process conflict, tag merge and undo set equality, note revision conflict content, task transition legality, reconciliation from every state.
- Extraction. The same fixtures the baseline used, asserting normalized hash, char count, block spans, kinds and anchors. HTML 1,411 and PDF 7,359 are the two known values. The corpus's 20,429 blocks are the golden set.
- Agent. Replay fixtures for both adapters through the transport, plus identity, cancel, failure and settlement. Transport selection may use replay. Acceptance may not, and section 10.3 says so.
- UI behavior. `open("./App.tsx")` per journey, then `press`, `waitFor`, `screenshot` and the rest of the documented steps. Selectors are the same vocabulary the legacy driver used, a label or visible text before structure. Every overlay is opened by its trigger and every option pressed by its label, because a test that only waits for a heading proves nothing about a `Select`, `Menu`, `Popover`, `Tabs` or a sortable header.
- Work counts, not timings. `workCounts()` and `Headless::work_counts()` deltas for list refresh and Reader paging are machine-independent, so a 1,000-row list that starts measuring text per row fails on a quiet machine and a loaded one. `Explain the Number` is the reason nothing else is asserted in a unit test.

### 10.2 Layer 2, packaged app and Accessibility Tree evidence

`nsh package --target macos` produces the ad hoc signed `.app`. Every acceptance launch sets `MAX_READER_DATA_DIR` to a fresh scratch directory. The log line naming the resolved directory is part of the evidence, and the validator refuses a run whose record does not name its own directory.

Evidence per journey, into `docs/pstack/nsh-migration/evidence/<slice>/`.

- The accessibility tree of the running bundle, with roles, names, state, the focused element and focus order, captured through the macOS accessibility tree rather than an in-app hook. The `agent-desktop` CLI available on this machine reads native accessibility trees and is the mechanism.
- Light and dark screenshots at 1,320, 1,120, 860 and 760 points.
- Reduced-motion and keyboard-only passes of the same journeys.
- The process list of the running bundle, asserting no Go binary, no Node process and no MyGo helper is present.

The legacy driver cannot be reused directly. `tools/verify/reader_verify.py` drives a MyGo automation socket and evaluates front-end script, and NSH has no equivalent. The replacement keeps everything that was not tied to the socket, which is the run directory layout, the freshness refusal, the doctor, the read-only SQLite fact table, evidence hashing, restart, and cleanup ownership. Journeys become `*.test.tsx` files under `nsh test --target macos`, and AX evidence comes from the tree capture rather than from a scripted page. The `TABLES` tuple and the check names carry over one for one so a row can be compared across versions.

### 10.3 Layer 3, read-only SQLite comparison

`tools/migration/compare_sqlite.py BEFORE AFTER --json-out verdict.json`, which already exists, is table-driven, and passed 18 behaviour tests plus an 82k-row self-compare. Both sides are opened `mode=ro`. All user tables and semantic foreign keys are compared. Normalization is explicit and limited to generated identifiers, timestamps, local fixture ports and performance durations. Citation offsets, version direction, provenance and audit history are never dropped to make a comparison pass.

Two comparison jobs per slice, both required.

1. **Legacy to new, same operations.** The legacy driver and the NSH driver replay the same user operations from the same fixtures, then their two databases are compared. Visible results and normalized facts must match.
2. **New to new, twice.** The 20-item corpus imported twice produces the same database as one import plus a duplicate-free second pass, which is the migration's own idempotency check rather than a legacy comparison.

Plus, on verification copies only, `PRAGMA foreign_key_check` and `PRAGMA integrity_check`, and the corpus database's 20,429 `text_blocks` with readable FTS5 chunks.

Real Agent acceptance is a separate gate and cannot be satisfied by replay. Pi and fx run as real child processes against `magpie/dgx-spark/Inkling-2-Mini`, with the identity from the child's own frames in the evidence file, plus cancel, a fail-closed wrong-model run, and a restart mid-task.

### 10.4 Baseline rows that cannot gate a unit yet

The matrix has rows that are `FAIL` or `UNMEASURED` at the baseline. None of them can gate a slice until they are decided, and the decision is recorded in `decisions.tsv`.

| Row | Problem | Decision required before |
| --- | --- | --- |
| fx Summary and Chat selection through visible settings | fails 2 of 2 at baseline, only the summarize default persists | S5. Reproduce as a known defect with a failing test, or fix as a named behaviour change with its own test. Not allowed to gate equivalence on a path that never worked. |
| Native Choose PDF picker | the automation socket cannot drive it | S4 |
| 100-page PDF extraction and timing | no fixture in this worktree | S4 |
| Live public URL capture | only the fixture server and collected corpus were used | S1 |
| Selections: tag a passage and Relation from the selection toolbar | not in the drive | S3 |
| Chart keyboard pick, crosshair, live region, Escape | DOM tests only | S8 |
| Reduced motion | CSS read only | S8 |
| IME composition in chat input | DOM test only | S5, then S8 |
| Copy and Regenerate answer buttons | DOM tests only, driver never clicks | S5 |
| Detail overlay below 1,120, and the 860 and 760 breakpoints | CSS read only | S2 for the overlay, S8 for the breakpoints |
| Legacy workflow harness | fails at progress-50 | use `reader_verify.py` as the gate driver, as the plan inputs say |
| Collector live refetch | cache lock manifest 1.1.0 against manifest 1.2.0 | S1 |

### 10.5 Performance gates

Same fixtures, same production settings, same machine state, on both versions. Each report carries samples, spread, errors, work counts and the measured limiter. Uptime is recorded with every run.

| Gate | Budget | Status |
| --- | --- | --- |
| packaged cold launch, 5 samples | median under 10 s | legacy 0.861 s, mixed 3.111 s, Rust 3.248 s, all inconclusive under load |
| 1,000-item Today, Timeline and Library refresh | under 2 s each | legacy passes the budget, timing inconclusive under load |
| 1,000-assignment tag merge and undo | under 2 s | legacy passes the budget, timing inconclusive under load |
| Agent Summary and Chat | 120 s cap plus citation validity, never a median | measured |
| Agent Relations | 240 s cap plus citation validity | measured |

The cold-launch row is the one place where both candidates look worse than the product they replace, so it gets a quiet remeasure before any claim either way, and the result decides whether a 2.3 s launch regression is accepted or fixed. Nothing here compares the two candidates' Agent timings, because there is one sample per cell and the fx first-result number measures a local warning, not model latency.

---

## 11. Vertical slices and deletion gates

Each slice ends in a local commit and one executable check. No slice starts until the previous check is green, which is `Sequence Work into Verifiable Units` applied to the risk order the domain inventory already gives.

**S0, foundations.** Scaffold the mixed app, set `dataDir` and the capability block, prove `${homeDir}` resolution against a scratch copy, generate the theme and the `ui` core controls, land `tools/verify/boundary_check.sh`. `nsh check`, `nsh build` and `nsh test` all green, and one journey existing end to end with a screenshot.

**S0b, the Reader premise, before any other plan is written.** `Attack the Premise` applies directly. Both candidate plans assume NSH 0.8.1 can render a document and report a text selection as a rune range. Nothing in the probes tested that. One bounded probe answers it. A screen with one `TextView` in TSX and one with `text_view` in Rust, a drag across a paragraph, and a print of what the view reports. Outcomes are recorded either way.

- If a selection range is readable, the Reader renders one document per version and maps the selection to `(version, block, span)` through the block spans, keeping WebView-like cross-block selection.
- If it is not, the Reader renders one element per block and selection is block-scoped with rune spans computed from block boundaries. That is a named behaviour change, needs operator approval, and gets its own baseline row before S1 closes.

**S1, store, capture, reader, one citation.** The riskiest slice, and the one that decides the mode.

Scope. Schema 5 on preserved databases, canonical identity, fetch, HTML and PDF extraction, quality gate, block formation, version finalization, Reader projection, one saved passage, one highlight, and one Agent citation resolving to the same rune range. One real article and one real PDF.

Gates, all required before S2.

- Nine preserved databases open read-only in the new stack with integrity `ok` and foreign keys clean, and their normalized dumps equal the baseline's after the documented normalization.
- The corpus database's 20,429 `text_blocks` and its FTS5 chunks are readable, including the `porter unicode61` tokenizer.
- Extraction parity on the baseline fixtures. HTML 1,411 characters and PDF 7,359 characters after newline normalization, byte-identical.
- Block spans, kinds and anchors byte-identical to the legacy path on the same normalized text.
- One citation verified inside the write transaction from block, quote and span, and one forced mismatch rolled back.
- Version 1 to 4 migration tests, a version 6 refusal, a forced mid-migration failure with a rollback restore, and a second open reaching the same state with no duplicate migration row.
- A guarded-write mismatch rolls back its sibling statements.
- A duplicate URL capture creates no second item, and an alias resolves to the canonical one.

Mode gate, stated as the evidence that would flip section 1.

- G1. A pointer drag inside one Reader block yields `(block, start, end)` matching the drag, and the words in that range equal the stored block text.
- G2. A citation with `(version, block, span)` scrolls the Reader to its block and paints exactly that rune range.
- G3. The packaged app exposes roles, names and state for the three panes and the selection toolbar in the accessibility tree.

If any of G1 to G3 fails in TSX within the slice budget, the UI layer moves to Rust before S2 and sections 2, 9 and 11 keep their shape while `src/` is replaced. Nothing in `ext/reader-core` changes, which is the whole reason to put this test first.

**S2, reading, Today, Timeline, Insights, layout.** Reading controls, the three projections, the seeded 1,000-item counts of 145 Today and 155 saved, page size 30, the 1,120 overlay, and the window chrome probe including the system-title-bar fallback. Gates. The reader-controls, today-queue and corpus timeline and insights journeys. Refresh budgets. The seeded counts. Light and dark screenshots at 1,320 and 1,120.

**S3, notes, selections, tags, saved views.** Human tag origin, rename keeping the id and adding an alias, merge and undo restoring the exact assignment set, Agent delete as a proposal until confirmed, and note revisions rejecting a stale edit with the current content. Gates. notes-selections, library-views, the human-tag corpus checks, and the 1,000-assignment merge and undo samples.

**S4, PDF import with the native picker.** Blocked until a real multi-page fixture baseline exists and the picker journey is drivable. Gates. PDFium checks on the new fixture, the picker end to end, and page locators surviving into citations.

**S5, Pi Agent.** Summary versions, regenerate, chat with selection context, streaming, cancel, restart, and the fx default-persistence decision. Gates. Both pi drives, the 15-of-15 restart evidence, the packaged-app process spawn proof, and real runs with the identity gate, cancel and fail-closed recorded from the child's own frames.

**S6, relations and Agent tag operations, both adapters.** Both-side citations, directed version pairs, dismissal per pair, later-version suggestions, recommendation separation, and idempotent repeated operation application. Gates. The relations journeys on pi and fx.

**S7, fx Summary and Chat.** Only after the S5 decision, and only against whatever that decision says the behaviour is.

**S8, visual finishing.** Themes, the 860 and 760 breakpoints after a new baseline, keyboard journeys, focus order and containment, chart keyboard and live region, and per-screen motion inventories verified in the running app. Gates. Light and dark screenshots at all four widths, the accessibility tree with roles, names, state and focus order, reduced motion, mixed-language overflow, and the finishing checklist per screen.

### 11.1 Exact deletion gates

Each row names the command that proves it and the slice after which it runs. Deletion happens in the same wave as the caller migration, never as a follow-up, which is `Migrate Callers Then Delete Legacy APIs`.

| Legacy subsystem | Delete after | Gate, as a command |
| --- | --- | --- |
| `internal/store` | S3 | `compare_sqlite.py` exits 0 on all nine preserved databases and on the fresh corpus imported twice, and `cargo test` covers guard rollback, citation mismatch and migration rollback. |
| `internal/domain` | S3 | The same comparator run plus the domain unit tests green in `cargo test`, and no remaining Go file imports `internal/domain`. |
| `internal/app`, `internal/ipc` | S3 | The nine feature journeys pass through the NSH bridge with no Go service bound, and `nsh test --target macos` is green. |
| `internal/ingest` | S4 | HTML 1,411 and PDF 7,359 byte-identical, six anomaly codes reproduced, the NIST text above 100,000 bytes preserved, the multi-page PDF with page locators, and the picker journey green. |
| `internal/agent`, `internal/agent/pi`, `internal/agent/acp` | S7 | Real Pi and fx runs with identity, cancel, fail-closed and restart recorded from child frames, and zero protocol mocks in the accepting run. |
| `frontend/`, `frontend/src/tokens.css`, the Bun build step | S8 | Every route renders from the generated theme, light and dark screenshots at four widths, an AX tree with roles, names, state and focus order, keyboard-only and reduced-motion journeys, and zero mixed-language overflow. |
| `cmd/reader`, MyGo window and bindings | S8 | The packaged bundle runs with no Go binary present, verified by the process list of the running bundle. |
| `scripts/reader-e2e/drive.py` socket driver, the MyGo automation socket, the socket paths in `tools/verify/reader_verify.py` | S8 | The NSH acceptance driver reproduces the nine journeys and restart, `evidence` validates with `ok: true`, and `cleanup` removes its own scratch. |
| `third_party/` Go and wasm assets (`pdfium.wasm`, `libSqlitecore.dylib`) | S8 | The bundle manifest lists no Go runtime, no wasm asset and no dylib outside NSH's own, and bundle size is recorded against the 250 MiB budget. |
| `--control-lg` | never ported | A grep for `control-lg` in the new tree returns nothing. Deletion by not copying, recorded so it is not reintroduced as "parity". |

After S8 the completion claim is the frame's ten statements with evidence at the final commit, and `NOT_MEASURED` and `NOT_IMPLEMENTED` count as unverified, never as pass.

---

## 12. Costs, unknowns, and rejected alternatives

### 12.1 Costs this design pays

| Cost | Size | Why it is accepted |
| --- | --- | --- |
| QuickJS in the bundle | mixed 51,962,339 bytes against 33,768,899 for pure Rust and a 33.66 MiB legacy bundle, inside the 250 MiB budget | buys 45% less UI code than pure Rust and a 55 ms edit loop |
| Idle memory | 112,416 KiB median against 104,176 for pure Rust and 125,952 at baseline | below the legacy figure |
| A real bridge with typed DTOs | four exports, one generated declaration file per crate | replaced by invalidation rather than mirroring, and linted at the crate boundary |
| Paging discipline | 30-row list pages, 120-block Reader pages, 201 rows maximum | forced by the 2 s call budget and the 200,000 node limit, and it is what keeps a 20,429-block corpus off the bridge |
| Two languages | Rust domain, TSX presentation | the legacy product already had three, and this keeps one of them as the only truth |
| Slice 1 carries the mode decision | one screen rewritten if the mode flips | cheaper than discovering it in slice 6 |
| Cold launch | 3.1 s measured against 0.861 s legacy, inconclusive | shared by both modes, remeasured before any claim |

### 12.2 Unknowns, each with the command that settles it

| Unknown | Settles it | Blocks |
| --- | --- | --- |
| `${homeDir}` placeholder in `nsh.json` `dataDir` under 0.8.1 | scaffold resolves a scratch copy and asserts the value | S0 |
| Native text selection reported as a rune range | S0b probe, both modes | S1, and the mode decision |
| Hidden title bar, traffic-light inset, sidebar vibrancy | S2 probe of `nsh/desktop` window options and the Rust desktop title-bar API | S2 |
| Packaged app may spawn `pi` and fx | the packaged bundle runs `--version` through both transports, child output in evidence | S5 |
| fx provider and model environment variables survive the child environment | the same packaged proof, fx only | S5 |
| `capabilities.network.hosts` expressing "any URL the user captures" | not on the plan, since capture keeps a Rust client; it would matter only if capture moved to NSH `fetch` | not blocking |
| FTS5 with `tokenize='porter unicode61'` under the chosen SQLite crate | S1 opens the corpus database and runs a MATCH | S1 |
| `nsh/base/plot` accessibility, if the chart is ever moved to it | not on the plan, since `ui/chart` is app-owned | not blocking |
| 860 and 760 breakpoint behaviour | a new resized-window baseline on the legacy app | S8 |
| VoiceOver, keyboard-only Reader selection, IME, focus containment | packaged AX and keyboard journeys | S5 and S8 |
| 100-page PDF timing, live public URL capture | new fixtures | S4 and S1 |
| Cold-launch and refresh timings on a quiet machine | rerun `benchmark-launch` and the seeded refresh harness at low uptime | any performance claim |

### 12.3 Rejected alternatives, with the reason

| Rejected | Reason |
| --- | --- |
| Pure Rust mode | measured 872 against 479 UI and process lines for the same fixture, and no observed edit restart. Kept as the fallback under the S1 mode gate, and its storage, extraction and transport advantages are already inherited. |
| Pure TSX | no SQLite and no PDF module in 0.8.1, and a sidecar breaks the runtime constraint |
| Rust domain behind a local RPC or sidecar | a second runtime and a second transport for truth the frame says must have one owner |
| Keeping Go as a migration helper | a permitted runtime fallback, which the frame forbids |
| Dual-writing both stores during the port | two writers of one truth, and rollback becomes ambiguous |
| Checking guarded row counts after commit | that is the baseline defect the design exists to remove |
| Guarding with the `WHERE` predicate alone | a zero-row update is silent and the batch commits half-applied |
| Compensating a failed batch with a second batch | trades a durable wrong state for two |
| One `TextView` per block without probing the single-document path first | changes cross-block selection, a user-visible behaviour, before proving it is necessary |
| `nsh/base/plot` for Insights | accessibility surface unproven, and the required keyboard, live-region and table equivalence is app-specific |
| Porting `tokens.css` as raw variables beside the NSH theme | two styling paths make a visual diff unfalsifiable |
| Returning changed rows and patching TSX arrays | a second copy of business truth that can drift |
| NSH `fetch` for capture | no user agent, no read-time byte cap, and the status map would move to after the allocation |
| WAL journal mode | adds files to the layout contract and changes crash semantics for no measured gain |
| Comparing the candidates' Agent timings | one sample per cell, and the fx first-result measures a local warning |
| Reproducing `--control-lg` | the declaration is undefined, so copying it preserves a bug |

---

## 13. Rubric check

Not a score. Each criterion with where it is answered and the alternative that was rejected on the way.

1. **Domain fidelity.** Sections 3, 4 and 5. 39 tables and schema version 5 replayed verbatim, sixteen branded identifiers with the legacy prefixes, half-open scalar-value spans, a directed `RelationKey` that is never sorted, monotonic note revisions, append-only `reading_events`, the idempotency key and `parent_task_id`, tag merge roles, and audit. Rejected: one table or one DTO per screen, and any proposal to "normalize" relation endpoints.
2. **Single ownership.** Sections 2.2 and 2.3, plus the crate boundary lint. One owner table with a single rule, four bridge exports, invalidation instead of mirroring, and no TSX write path into domain state. Rejected: returning changed rows to patch in TSX, and a Rust cache mirrored into TSX for speed.
3. **Failure safety.** Sections 5.2 to 5.5, 8.4 and 11. A verified backup before any write, rollback by rename, per-step idempotent reconciliation, guards and citation checks inside the transaction, cancel and restart semantics, and a lock file for the inter-process case the baseline never tested. Rejected: post-commit guard checks, compensation batches, and WAL.
4. **Native product fidelity.** Sections 7, 9 and 10. The four recorded radii, one generator with two outputs, an app-owned control set, motion tokens with a per-screen inventory, the 1,120 overlay and three scroll owners, chart accessibility with its data table, and the extraction parity numbers. Rejected: `nsh/base/plot`, a second styling path, and inventing 860 and 760 rules without a baseline.
5. **Verification leverage.** Section 10. Three layers, each on the real thing. `cargo test` and `nsh test --target macos` on real database copies, a packaged-app accessibility tree and screenshots, `compare_sqlite.py` read-only on both sides, work counts instead of timings, and real Pi and fx runs with the identity taken from the child. Rejected: replay-only Agent acceptance, headless screenshots as visual proof, and dropping rows or offsets to make a comparison pass.
6. **Migration economy.** Sections 11 and 12. Nine slices ordered by measured risk, with the two riskiest premises probed before any other plan is written, each slice ending in one command, and a per-subsystem deletion gate with the command that proves it. Rejected: a big-bang port, a compatibility shim between the two stores, and deleting legacy code in a follow-up wave after the callers moved.
