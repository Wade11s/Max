# Max to native NSH — architecture (candidate-3)

Status: architecture artifact only. No production code, no build claim.
Baseline: `2a3d31085c861cfb46695d2176994626cdccb66d`. NSH CLI evidence: 0.8.1.
Evidence roots: `frame.md`, `data-contract.md`, `baseline/matrix.md`,
`inventory/domain.md`, `inventory/ui.md`, `inventory/nsh-capabilities.md`,
`mode-experiments/decision-table.md`, `live-protocol/report.md`,
`extraction-comparison.md`, plus the schema authority
`internal/store/schema.go` (schema v5) and domain transitions in
`internal/domain/` read for this artifact.

Principle shaping (leaf skills read this session): Foundational Thinking put
schema, ownership, and verification before pages. Model the Domain encodes
reading, extraction, task, relation, tag, and note rules as state machines,
not scattered conditionals. Type System Discipline brands identifiers and
parses at boundaries. Boundary Discipline puts the agent identity gate and
citation verification at the storage/protocol boundaries. Make Operations
Idempotent governs capture, migration, and task settlement. Prove It Works
requires the packaged app, real database copies, and real Pi/fx processes.
Sequence Work into Verifiable Units orders the slices and deletion gates.
Laziness Protocol rejects a new schema, a new data directory, and a second
source of truth.

## 1. Decision

**Selected mode: pure Rust** for the complete migration.

- App: Rust NSH app (`nsh.json` `"rust"` with `"root"`, per the 0.8.1 mode
  table). No TSX layer, no QuickJS, no Node/Bun, no Go, no MyGo, no WebView.
- All domain, storage, extraction, agent transport, and UI code is Rust.
- No exact NSH element signatures are asserted in this artifact. Every NSH
  surface used is limited to what the evidence names (`virtual_list` as
  exported by the 0.8.1 crate, the `TextView` HTML-to-plain-text path used
  in the probes, worker-thread subprocess offload, `nsh check/build/test/run`,
  `cargo check/test`). Slice 0 confirms each name, prop, and capability from
  the resolved 0.8.1 crate source and generated declarations before use.

### Why the evidence favors pure Rust here

Both remaining candidates passed the same functional probes (see §9 for
numbers and limits). The deciding measured differences are:

| Measured on the same probes | TSX with Rust | Pure Rust |
| --- | --- | --- |
| Package bytes | 51,962,339 | 33,768,899 |
| Idle RSS after 1 s (median) | 112,416 KiB | 104,176 KiB |
| UI plus process source lines | 479 | 872 |
| Edit feedback | 55 ms TSX hot update | No automatic restart observed within 120 s |
| Packaged journeys passed | 6 | 4 |
| Live Pi/fx runs (12 cells) | 12/12 expected verdicts | 12/12 expected verdicts |

Storage, HTML extraction, PDF extraction, subprocess streaming/cancel, and
live protocol all tied. Pure Rust therefore wins on the criteria that are
hard to retrofit: one language owns domain state and view state with no
typed bridge and no DTO mirror that can become a second truth; package is
18,193,440 bytes smaller; median idle RSS is 8,240 KiB lower; there is no
JavaScript VM in the shipped app. Max's core is system work (SQLite
transactions, PDFium extraction, subprocess streaming), which is the
documented pure-Rust fit.

### Cost accepted, and the gate that controls it

Pure Rust costs more UI code (872 vs 479 probe lines) and a slower edit loop
(no automatic restart was observed in the probe session). Its packaged-journey
evidence is thinner (4 journeys, 3 macOS checks vs 6 and 8). The main
unproven surface is native Reader text selection, dialogs, and accessibility
at legacy fidelity.

That risk is concentrated, not spread. Slice 1 (§8) is a hard gate: if the
Reader slice cannot reproduce text selection (mouse and keyboard), dialog
behavior, focus return, and native accessibility evidence at the required
fidelity, migration stops at that gate and the mode decision is re-opened
with that evidence. Legacy code is untouched until then. Re-opening the
decision at a gate is not a runtime fallback. The shipped app has exactly
one mode.

### Rejected alternatives

1. **Pure TSX.** Excluded by source evidence. NSH 0.8.1 standard modules
   include no SQLite and no PDF extraction. An external storage or parser
   sidecar would violate the final runtime constraint and split ownership
   of domain truth.
2. **TSX with Rust (mixed).** Rejected on measured cost and ownership, not
   capability. It tied on storage, extraction, subprocess, and live Pi/fx.
   It loses 18,193,440 package bytes, 8,240 KiB median idle RSS, and one
   owner per state (every domain command needs a typed bridge; TSX DTO
   mirrors are a standing duplicate-truth risk). Its real benefits are
   acknowledged: 393 fewer probe lines, 55 ms hot update, more packaged
   journey passes. Those buy iteration speed, not correctness, for a
   bounded, inventoried UI surface. The Bun-shim live harness used for the
   mixed probe is a probe only; it is not NSH in-app execution and a Bun or
   Node runtime in production would violate the frame definition of done.
3. **`readability-rs.text` as normalized output.** Measured: 1,477 chars,
   paragraph breaks dropped. Rejected. The accepted path runs readability
   extraction, then the `TextView` plain-text conversion on the extracted
   HTML, then block formation (§5).
4. **`pdfium-embed::page_text`.** Measured: truncates the smoke PDF at the
   page edge (4,918 bytes). Rejected. The accepted path reads the raw
   character stream and normalizes newlines (7,359 chars, identical to
   legacy).
5. **A new schema or the NSH default data directory.** Rejected. The app
   must open the existing v5 database at the legacy location (§4).
6. **Sorting relation endpoints.** Rejected. Relations are directed; the
   key includes source, target, type, and both versions as ordered fields.
7. **Reproducing baseline defects for parity.** Two named defects are fixed,
   not reproduced: guarded-write row counts checked after commit, and
   citation quote-vs-blob verification absent at the store boundary (§4).
   Two baseline failures are treated as named behavior changes with their
   own gates: fx Summary/Chat selection timeout, and the legacy
   `scripts/reader-e2e` harness failure (§7, §8).
8. **A Go/MyGo/React sidecar during migration in the shipped app.**
   Rejected. Legacy coexistence is repo-level comparison only, until the
   deletion gates in §8. The packaged NSH app never falls back.

## 2. Module boundaries

All modules are Rust. Dependencies point one way: UI → application commands
→ store/agent/ingest services → domain (pure). Domain imports no SQLite, no
NSH UI types, no process or network types.

| Module | Owns | Must not do |
| --- | --- | --- |
| `domain` | Branded IDs, enums, record validation, pure transitions (§3), quote location, chunk splitting | I/O, SQL, subprocess, wall-clock reads (time is a parameter) |
| `store` | The only SQLite connection set and the only writer serialization; migrations; guarded transaction executor; citation/blob verification inside transactions; bounded reads (§4) | UI state, network, subprocess |
| `blobs` | Content-addressed files under the data directory: tmp write, atomic placement, hash verification, startup tmp sweep (§4) | Deciding what a blob means; DB writes |
| `ingest` | Fetch boundary, failure classification, readability extraction, PDF extraction, normalization, block/chunk formation (§5) | Direct DB writes (hands a finalized version plan to `store`) |
| `agent` | Pi and fx subprocess lifecycle, identity gate, frame parsing, streaming events, cancel/settle (§6) | Writing artifacts directly; deciding task state (settlement goes through `store`) |
| `app` (composition) | Root wiring, startup sequence, single-writer lock, command dispatch, query projection calls | Domain rules |
| `ui` | Theme tokens, motion tokens, app-owned controls over their `nsh/base` counterparts, pages, menus (§7) | SQL, file paths, process handles, business state |

Boundary rules:

- External data (DB rows, blob bytes, HTTP responses, subprocess frames,
  settings values, file-picker results) is untyped until a parse function in
  the owning module returns the §3 types. Internal code trusts typed values.
- The UI issues commands. A command names intent (for example finish-reading,
  save-note with expected revision, settle-task). The store plans statements,
  verifies guards and citations, and commits or rolls back as one unit.
- Query results are snapshots for one screen. They are never written back.
  After a write command, the screen re-queries.
- The agent streaming buffer is ephemeral UI signal state. Only a settlement
  transaction creates durable artifacts.

Exact crate pins are a Slice 0 output, taken from the probe lockfiles and
0.8.1 crate sources, not invented here: SQLite crate (`rusqlite` or the
equivalent proven in the probes), readability crate, PDFium binding, HTTP
transport for fetch (see Unknowns, §10). `cargo metadata` source paths are
the authority for every NSH API name.

## 3. Domain records and state machines

### 3.1 Typed identifiers and primitives

Every schema primary key becomes a distinct newtype over a non-empty string,
validated once at parse time. No function accepts two different kinds of ID
as the same type.

`ContentId`, `VersionId`, `BlockId`, `ResourceId`, `NoteId`, `TagId`,
`TaskId`, `EventId`, `RelationId`, `MergeId`, `ProposalId`,
`RecommendationId`, `ViewId`, `MessageId`, `AssignmentId`, `AuditId`.

Other branded primitives: `ContentType` (`blog`, `x_post`, `tech_report`,
`paper`), `BlockKind` (`paragraph`, `heading`, `quote`, `code`, `list_item`),
`Origin` (`human`, `agent`), `Language` (`zh-Hans`, `en`), `AgentId`
(`pi`, `fx`), `TargetModel` parsed as provider/model split on the first
slash so model ids keep their own slashes, `RuneRange { start, end }`
(half-open, `end > start >= 0`), `ProgressBps` (0..=10000), `BlobRef`
(64-char lowercase hex SHA-256, size >= 0, non-empty media type),
`IdempotencyKey` (non-empty), timestamps as integer epoch milliseconds
matching storage (`*_at_ms` columns). Zero time is invalid where legacy
validation requires a time.

### 3.2 Records (schema v5 is the column authority)

Table and column definitions are exactly `internal/store/schema.go` v1–v5.
This architecture adds no column, table, or index at v5. The Rust record for
each row mirrors those columns under the branded types above. Groups:

- **Content:** `resources` (id, kind in `content_item|passage|highlight|
  note|summary`); `content_items` (type, title, author, source,
  canonical_url, current_version_id, reading state fields §3.3, acquired/
  opened/completed/archived/triaged/shortlisted/planned timestamps,
  updated_at); `content_versions` (ordinal >= 1 unique per content,
  extraction state §3.3, original/normalized `BlobRef`s, parser, sanitizer,
  retrieval, failure code/message, created/finalized); `content_version_
  aliases` (version, alias); `text_blocks` (unique version+index, half-open
  rune range, optional page > 0, anchor, kind defaulting to `paragraph` for
  pre-v5 rows); `search_chunks` (derived FTS5 rows, max 1200 runes per
  chunk, lossless split preferring a whitespace boundary in the second
  half).
- **Reading history:** `reading_events` (append-only post-command snapshot:
  kind, at, state, completion, progress, archived, shortlisted).
- **Planning:** `today_overrides` (position, hidden_at, updated_at);
  `saved_views` (name unique case-insensitive, type/state/tag filters,
  sort `newest|oldest`, pinned_at); `settings` (key/value rows, §3.5).
- **Agent:** `agent_tasks` (§3.4) plus `agent_task_inputs` (chat question
  and optional selection block/quote/range);
  `reading_recommendations` (unique task+content, status
  `suggested|dismissed`).
- **Graph:** `relations` (directed key below, type `related|extends|
  contradicts`, status `suggested|pinned|dismissed`, rationale, evidence,
  origin, task); `relation_citations` (per-side `from|to` ordinals);
  `relation_dismissals` (directed version-pair key).
- **Tags:** `tags` (canonical name, origin, merged_into/merged_at pair);
  `tag_aliases`; `tag_assignments` (unique tag+resource, origin, reason,
  task, merge id and role `''|moved|duplicate`); `tag_merges` (moved and
  duplicate counts, undone_at, superseded_at); `tag_audit`;
  `tag_pins`; `tag_delete_proposals` (unique task+tag, resolved_at).
- **Notes and summaries:** `notes` (resource unique, revision >= 1);
  `note_revisions` (note+revision primary key, parent revision, origin,
  task); `note_links`; `summaries` (unique content+version, agent, model,
  language, partial flag, coverage, task); `summary_claims` (ordinal);
  `summary_citations`, `chat_citations`, `relation_citations` (all §3.4
  citation shape); `chat_messages` (role `user|assistant`; assistant rows
  must carry agent, model, language); `passages` and `highlights`
  (resource, content, version, block, quote, range, page).

Invariants carried from the schema CHECK constraints are domain validation
rules, not recommendations: finished reading state iff completion kind
non-empty iff completed_at present; progress within 0..10000; citation and
block ranges satisfy `end > start`; tag merge pointer and merge time are
both present or both absent; active tag names unique among unmerged tags;
one active agent task per idempotency key.

### 3.3 Content and reading state machines

**Extraction:** `pending → succeeded`, `pending → failed`. Terminal states
never mutate. Succeeded requires a valid normalized `BlobRef`, a
finalization time, and no failure detail. Failed requires failure detail
and a finalization time. A retry or re-extraction creates a new version
(ordinal = max + 1); it never edits a terminal version. Invariant:
`current_version_id` never points at a `pending` version. Which terminal
state the pointer moves to on failure is pinned by Slice 1 parity tests
against legacy write plans (Unknowns, §10) — the architecture fixes the
invariant, not the unmeasured detail.

Failure codes observed in baseline evidence: `not_found`, `restricted`,
`missing_body`. The full code set stays in the `ingest` classifier (§5);
codes are stored verbatim in `failure_code`.

**Reading:** state `unread | reading | finished` with completion kind
`'' | read | skimmed`, plus orthogonal nullable timestamps for archive,
shortlist, triage, and plan. Transitions (pure functions, each returning
the updated item and the `ReadingEvent` snapshot to append in the same
transaction):

- Open: `unread → reading`; `reading` and `finished` unchanged. Always sets
  last_opened, sets triaged if absent, updates updated_at.
- Progress(bps): sets progress only; range-checked.
- Finish(kind): only from non-finished. Sets finished, completion kind,
  completed_at, progress to 10000, triaged if absent. A finished item must
  be reopened before completion kind changes.
- Reopen: only from finished. Back to `reading`, completion kind and
  completed_at cleared. Progress value is preserved exactly as legacy
  leaves it (parity-tested, not "improved").
- Archive(on) / Shortlist(on): set or clear the timestamp; setting marks
  triaged. Fully independent of reading state and of each other. Undo is
  the same command with `on = false`.
- Plan(when?): sets or clears planned_for.
- Triage: sets triaged_at once.

Every transition appends its event in the same transaction as the item
update. Completion history therefore survives reopen.

### 3.4 Agent task and citation machines

**Task:** `queued → running → succeeded | failed | cancelled`, and
`queued → cancelled | failed`. Terminal states absorb nothing further.
Budgets from legacy domain: 120 s standard (summarize, chat), 240 s
relations.

- Submit: if an active task exists for the idempotency key, it is reused.
  If the latest task for the key succeeded, it is reused (no duplicate
  work). Otherwise a new `queued` task is created with `parent_task_id`
  pointing at the latest, attempts = 1. Regenerate always creates a new
  task and is refused while an active task exists.
- Start: `queued → running`, started_at set once, runtime identity
  recorded when observed. First-result time is written once.
- Settle success: terminal state, result resource, and all artifacts
  (summary plus claims plus citations, chat assistant message plus
  citations, relations plus per-side citations, recommendations, tag
  proposals or assignments as applicable) commit in **one transaction**.
  A succeeded task with no artifact, or artifacts with no succeeded task,
  is unrepresentable in the settlement path.
- Settle failed/cancelled: no reply, summary, relation, or recommendation
  artifact is written. Cancel writes no reply and no summary (baseline).
- Reconcile on startup: `running → failed` with code `interrupted`, no
  artifact, no auto-retry (baseline: restart mid-task 15/15 on both pi
  runs). Queued-task restart behavior is **unknown** and gated (§6, §10).

Task records provider/model requested, plus runtime provider/model/response
model observed. Credentials and base URLs never enter records or logs.

**Citation:** `{ version_id, block_id, quote, start, end, page? }` with
`end - start == rune_length(quote)`. A citation is valid only when all hold
inside the writing transaction (§4): block belongs to the named version and
content; range lies within the block and within the normalized text;
`normalized_runes[start..end] == quote` exactly; page matches the block's
page (null handling pinned by Slice 1 tests). Summary claims each carry at
least one citation. Chat and relation citations use the same shape.
Passage, highlight, and chat-selection ranges use the same verifier.

**Relations:** key `(from_resource, to_resource, type, from_version,
to_version)`, directed, never sorted. Empty version strings are the
version-less sentinel and are preserved (human relations may be
version-less; that case has no baseline test and is a Slice 5 gate).
Dismissal stores the directed version-pair key; a later version pair may
suggest again. Pin is a status change on the same key. A discover task with
no readable neighbor settles `succeeded` with no relation.

**Tags:** merge creates a `tag_merges` row with moved/duplicate counts,
moves or deduplicates assignments with merge roles recorded, and retains
aliases and audit history. Undo restores from the merge row and marks
`undone_at`; a superseded merge records `superseded_at`. Rename keeps the
tag id and adds/updates the alias. Agent tag delete is a proposal row only;
it deletes nothing until a human confirms (§6).

**Notes:** revision increments monotonically. Save requires
`expected_revision == current_revision`; a stale save is rejected and
returns the current title/markdown with its revision. Every accepted save
appends a `note_revisions` row (parent = previous revision, origin
human/agent, task id when agent-written).

### 3.5 Settings

`settings` rows are preserved verbatim. Known keys are parsed into typed
values at the `store` boundary; unknown keys round-trip untouched. The
legacy key inventory (agent defaults per task kind, provider disclosure
gate, sidebar persisted choice, Today stale threshold, others) is extracted
from legacy code in Slice 0 and pinned by tests — this artifact does not
invent key names beyond the one key the probes observed
(`agent.provider.disclosure`). Changing the default agent starts no task
(baseline). Agent defaults are per task kind, defaulting to pi.

## 4. Storage: same schema, same blobs, guarded transactions

### 4.1 Location and layout

- Data directory: `${homeDir}/Library/Application Support/Max Reader`,
  configured explicitly. The NSH default under `com.max.reader` is refused
  by configuration review, not discovered at runtime.
- Override: `MAX_READER_DATA_DIR` for every isolated verification launch.
  No test or drive uses the default location.
- Layout unchanged: `reader.db` (schema v5), `blobs/sha256/<2 hex>/<rest>`
  for original and normalized bytes, `blobs/tmp` for partial files.
- The agent work directory is adapter-specific scratch, never evidence and
  never a source of domain truth.

### 4.2 Opening an existing database

1. Resolve and verify the intended data directory (canonical-path compare
   where the platform allows; symlink policy pinned in Slice 0). Acquire
   the single-instance lock. Lock mechanism is a Slice 0 pin from 0.8.1
   capability evidence; the invariant is one writer process.
2. Read `schema_migrations`. Refuse a version newer than 5. A v5 database
   needs no format migration.
3. If migration is required: copy `reader.db` (and rollback metadata) to a
   verified backup first — copy, then `integrity_check` and row-count check
   on the copy, preserving permissions. Any backup failure aborts before
   any write.
4. Apply each missing migration (v1→v5 statement lists from the schema
   authority) in one transaction including its `schema_migrations` row.
5. Reconcile (§6 restart): interrupted tasks, tmp blobs, derived
   `search_chunks` rows. Reconciliation is idempotent — deriving the goal
   state from current rows, never from remembered intent.
6. Verify on the opened copy in tests: `PRAGMA foreign_key_check` clean,
   `integrity_check` clean.

Rollback: the verified backup is kept until the new store opens and all
migration checks pass. On any failure the connection closes and the backup
is restored by atomic rename over `reader.db`. A second attempt reaches the
same end state without duplicating migration rows or artifacts. Migration
tests run only on copies of isolated legacy databases: v1–v4 → v5, forced
failure mid-migration with rollback restoration, newer-version refusal.
Raw copies stay outside git (corpus redistribution limits).

### 4.3 Guarded writes and citation verification inside the transaction

The store exposes one write path. A command produces a write plan: an
ordered statement list where each statement carries its expected
affected-row count and its preconditions.

Execution, all under the single-writer serialization (one store mutex held
across planning and execution, replacing UI-level serialization):

1. `BEGIN` (immediate write transaction).
2. For each statement: execute, compare actual affected rows with expected.
   Any mismatch aborts the whole batch (fixing the baseline defect where
   counts were checked after commit).
3. Citation-bearing statements first run the verifier inside the same
   transaction: read the normalized blob by the block's version hash,
   check block ownership, range-within-block, range-within-text, exact
   quote equality at the rune range, and page. Reading an immutable blob
   inside the transaction window is safe because blobs are
   content-addressed and never mutated.
4. Version-finalization statements additionally verify every block range
   fits the normalized rune length (baseline gap, now a gate).
5. `COMMIT` only after every check passes. Any error rolls back the batch,
   including sibling statements and the reading-event or artifact rows.

Read path: every query is bounded (legacy bound: at most 201 rows) and list
pages use keyset cursors on the schema's index orderings. Repository reads
take cursor + limit (limit clamped to the bound) and return page + next
cursor. Long Reader block lists page by `block_index` cursor; the legacy
paging rule for blocks is pinned in Slice 1 (Unknowns). No unbounded
`SELECT` exists in the store API.

Derived search rows: finalization inserts `search_chunks` in the same
transaction as blocks. Startup reconciliation compares chunk counts per
block against the deterministic split of block text; mismatch rebuilds
derived rows only. Whether the chosen SQLite build provides the FTS5
`porter` tokenizer named in the schema is a Slice 0/1 gate (Unknowns) —
search parity is tested, not assumed.

### 4.4 Blob write protocol

Write to `blobs/tmp/<unique>` on the same filesystem, flush and sync,
verify SHA-256 and size, then rename to `blobs/sha256/xx/rest`. If the
target exists, verify hash and size and treat as success (idempotent
retry). DB transaction follows blob placement, so a referenced hash always
resolves. A crash between rename and commit leaves an unreferenced blob,
which is harmless and countable; startup sweeps only `blobs/tmp`, never
referenced blobs. Orphan-final-blob handling beyond counting is an unknown
pinned in Slice 1; deleting unreferenced final blobs is not proposed.

## 5. Capture, extraction, and reading flows

**Capture URL.** Fetch boundary classifies outcomes before domain records
exist: success bytes, `not_found` (404-class), `restricted` (403-class and
access-restriction markers in body), redirect/alias to a canonical URL.
Canonical duplicate URL (direct or via alias resolution) returns the
existing item with no duplicate version; the UI toast is transient state.
Dead and restricted captures record a failed version with the failure code
and no knowledge text. Prompt-injection text in a fetched body is stored as
data only; no instruction path reads content as commands.

**HTML extraction.** Readability extraction (probe-proven crate family),
then plain-text conversion of the extracted HTML to preserve paragraph
boundaries, then quality gate: no article body or below the legacy quality
threshold ⇒ `missing_body`. Restricted-body markers are checked as legacy
does. Output: normalized text, blocks with kinds, rune ranges, anchors.
Measured parity anchor: probe HTML 1,411 chars identical to legacy;
`readability-rs.text` direct output (1,477 chars, breaks dropped) is the
rejected control case in tests.

**PDF extraction.** PDFium raw character stream per page (not the
page-rectangle API), newline normalization, page index per block. Measured
anchor: smoke PDF 7,359 chars identical after normalization. The 100-page
PDF and timing are **unmeasured**; Slice 7 gates them. Native file picker
for `ImportPDFPath` equivalence is **unmeasured** (legacy automation cannot
drive it); Slice 0 confirms picker capability, Slice 7 requires a packaged
app drive or an explicitly blocked row.

**Finalization transaction.** One guarded transaction inserts the version
row (succeeded), blocks, chunks, aliases, moves the current pointer per the
pinned rule, and verifies block ranges against the normalized blob. Retry
creates a new pending version; the failed version stays terminal and
readable as failure state in the Reader (no body, retry affordance).

**Reading.** When the current version succeeded, blocks render from it.
Open, progress (50% ⇒ 5000 bps), finish read/skimmed, reopen, archive/undo,
shortlist, plan, triage go through §3.3 commands. Citation and selection
resolution always addresses `(version_id, block_id, rune_range, page)` and
re-verifies against the normalized blob at open/save time.

Fetch transport details (HTTP client, redirect/alias canonicalization,
retries) are not named by the probe evidence beyond outcomes. They are
extracted from legacy `ingest` behavior and pinned by the corpus anomaly
tests in Slice 7 (Unknowns, §10). Live public URL capture is unmeasured at
baseline and remains a manual gate, never inferred from fixture-server runs.

## 6. Selections, notes, Tags, Relations, projections, Agent, restart

**Selections.** Save Passage, Highlight, and Note-from-selection create
resources bound to version/block/quote/range/page, verified at write time
(§4.3). Tag-from-selection and Relation-from-selection toolbar actions are
unmeasured in the legacy real-app drive; Slice 3 drives them in the
packaged app before claiming parity. In-progress selection (not yet saved)
is transient UI state owned by the Reader; abandoning it writes nothing.

**Notes.** Create from selection or standalone; save via expected-revision
command (§3.4). Global notes list is a bounded query. Opening a cited
passage from a note marks the block/range in the Reader (transient view
state, driven by the stored citation). Save Summary / Save Chat reply to
Note happens only on explicit user action (baseline, both agents).

**Tags (human).** Create, assign with `origin=human`, rename keeps id and
alias, counts follow reading commands.

**Tags (agent).** Create/assign/merge carry provenance (`origin=agent`,
task id) and are idempotent on repeat. Merge undo restores from the audit
and merge rows. Delete arrives only as a proposal; human confirm resolves
it. What confirm does to assignments is pinned in Slice 5 against legacy
plans (Unknowns). Tests must cover >200 tags and relation-prompt tag
overflow — both are baseline gaps with no legacy evidence.

**Relations.** Discover task settles with suggested relations carrying
rationale and exact citations on both sides, directed keys, version scope.
Pin prioritizes; counts on cards follow reading commands. Dismissal stores
the directed pair (§3.4). Recommendations are a separate list from
Continue/Shortlist, dismissable, and work (degrade to empty) with zero
tasks. Failure/identity/cancel paths write no relations.

**Today.** Pure projection, no persisted list: Continue plus Shortlist
sources in manual order (`today_overrides.position`), hide/restore
(`hidden_at`), stale-threshold edit via settings. The exact legacy
projection rules are pinned by Slice 2 tests against preserved databases;
this artifact fixes ownership (query-time projection over `content_items`
+ overrides), not the unmeasured ordering details.

**Timeline.** Acquisition totals and remaining, week/day groups, and
completion history from `reading_events` (finish kind) after reopen.
Seeded-count parity is baseline evidence; the NSH drive re-checks counts.

**Insights.** Saved/finished totals must match the store service counts.
Charts render with accessible name and an equivalent data table; no chart
motion. Chart week grouping is **unknown**: current code groups by
local-time weeks, older design text says UTC. Slice 6 verifies against a
preserved database result before encoding any rule. Detail panel absence
on Insights is preserved.

**Library.** Type filter, reading-state filter, tag filter, sort
newest/oldest, pagination at 30 with keyset cursor, saved views
save/apply/pin/delete with items preserved. Baseline real-app evidence
covers type filter and views; state/tag/sort selects were seed-only.
Slice 2 drives all selects in the packaged app.

**Agent tasks (pi and fx).** Both adapters live in `agent` (Rust), one
coordinator owns running children. Transport facts measured live in both
idioms (12/12 runs, target `magpie/dgx-spark/Inkling-2-Mini`):

- Identity is gated **before prompt send**. Pi: `get_state` plus the
  assistant `message_end` both name provider/model (verified twice); the
  gate also re-checks at settlement. fx: `session/new` config plus both
  `set_config_option` replies (flat `value` shape; nested shape measured
  to fail with JSON-RPC -32602). Neither protocol rejects an unknown model
  at startup; wrong identity echoes back, so the pre-prompt gate is the
  only fail-closed point. Mismatch ⇒ prompt never sent, task fails closed,
  no artifact. Exact stored error code follows legacy adapters or is a
  named new code pinned in Slice 4 tests.
- Streaming: Pi text blocks only (thinking content excluded); fx thought
  chunks counted, never merged into answer text; fx bootstrap/skill
  discovery chunks never enter artifacts (measured text starts with a
  warning chunk that production must strip or exclude by chunk type).
  No envelope syntax reaches screen or store (baseline).
- Cancel: protocol abort (pi) or session cancel notification (fx), then
  await settlement (`aborted`/`cancelled`) before the terminal transaction.
  Cancel writes no artifact.
- Disclosure gate: no first run before user disclosure confirmation
  (persisted setting). Changing the default agent starts no task.
- Chat: user turn stored with the task input (question plus optional
  selection context); selection context is consumed after submit and not
  replayed. Coverage label appears iff partial. Chinese claims, every
  claim cited, citations open exact slices (baseline pi). Copy and
  Regenerate buttons are DOM-test-only at baseline; Slice 4 drives them.
- fx Summary/Chat via visible settings **failed at baseline** (selection
  timeout; only the summarize default persisted). This is a named behavior
  change: the NSH settings flow must pass a live fx summarize and chat run
  or the row stays FAIL/BLOCKED. Relations through fx passed at baseline
  and must keep passing.

In-app sandbox execution is **unproven for both modes**: the mixed live
harness ran under Bun through a shim, the Rust harness as a standalone
binary. Whether the packaged NSH app may spawn pi/fx, pass the fx provider/
model environment, and offload on a worker thread is a Slice 0/4 gate in
the packaged app (Unknowns). Timeout, provider-auth-failure, and
malformed-frame handling were not probed; Slice 4 gates them against
legacy adapter behavior. Live durations are n=1 per cell and support no
mode ranking; fx first-chunk timing measures a local warning, not model
latency.

**Restart recovery.** Startup order: lock → verify directory → sweep
`blobs/tmp` → migrate if needed (backup first) → reconcile tasks
(`running → failed/interrupted`, no artifacts, no auto-retry; panel wording
copied from legacy UI) → reconcile derived search rows → open UI.
Streaming buffers, in-progress selections, and unsaved drafts are
discarded. Queued tasks, pending extraction versions after a crash, and
orphan final blobs follow rules pinned by crash-fixture tests in Slices
1/4/8 before they are coded (Unknowns). Every reconciliation step is
idempotent: a second restart is a no-op.

**State ownership summary.**

| State | Single owner | Durable? |
| --- | --- | --- |
| Domain rows (all §3.2 tables) | `store` (SQLite) | yes |
| Blob bytes | `blobs` (filesystem under data dir) | yes |
| Settings values | `store.settings`, parsed typed at boundary | yes |
| Active child processes, in-flight frames | `agent` coordinator | no |
| Live streaming text on screen | `agent` coordinator ephemeral signal | no |
| Selected item, sidebar, scroll, dialogs, toasts, chart pick, focus | owning `ui` component | sidebar choice persists via settings |
| Reader in-progress selection, note editor draft | owning `ui` component | no (draft loss on restart pinned in Slice 3) |
| Query result snapshots | screen component, rebuilt by re-query | no |

## 7. Native UI foundations

Build order is foundations before pages (frame workflow): theme tokens,
motion tokens, app-owned controls, then screens.

**Semantic theme.** Generated from `tools/design/tokens.mjs`; the generated
accent is `#5d6ad2` (not the approximate `DESIGN.md` value). Color roles are
semantic tokens consumed by controls. No raw hex in presentation code.
Light and dark are token sets over the same roles; system setting restored
after verification (baseline checks oklch-rendered surfaces — NSH token
rendering is screenshot-compared, values are not assumed).

**Visual language preserved from current code** (not older audits): compact
system typography, hairlines, restrained surfaces, one accent; radii 4 px
tags, 6 px buttons/inputs, 8 px cards/panels, 12 px dialogs; 48 px title
region, hidden system title bar, traffic-light inset, sidebar vibrancy
(feasibility probed Slice 0); separate sidebar/main/detail scroll owners;
long titles, URLs, and mixed-language text wrap with zero horizontal
overflow (baseline: Chinese note + English UI, overflow 0).

**App-owned controls** (each wrapping its `nsh/base` counterpart, styled
once in `ui`, with all parts and states styled — an unstyled part is a
defect even when tests pass): `Icon` (one SVG family, no text glyphs),
`Button`, `IconButton`, `Input`, `Textarea`, `Field`, `Select`, `Menu`,
`Popover`, `Tooltip`, `ContextMenu`, `Tabs`/segmented control, `Dialog`,
`AlertDialog`, `Sheet`, `Toast`, `Separator`, `Badge`, `Surface`,
`ListItem`, `Empty`, `Spinner`; plus sidebar/navigation rows, title bar,
virtualized content lists, Reader text and selection controls, accessible
chart components, and a native macOS application menu carrying the same
commands and shortcuts as keyboard bindings. Exact constructors/props come
from resolved 0.8.1 sources in Slice 0. Features import only `ui` controls;
a missing look becomes a new variant in `ui` first.

**Layout.** Above 1120 px: 216 px sidebar, fluid main, 344 px detail panel.
At 1120 px and below: inline detail hidden, 344 px right overlay (current
code behavior; older `DESIGN.md` wording is superseded). Below 860 px and
760 px breakpoints are **unmeasured** (CSS read only); Slice 9 captures
resized-window evidence in legacy and NSH before encoding changes. Insights
has no detail panel. Both Agent entry points exist: shared detail panel
and standalone Agent page.

**Motion tokens.** 100 ms control transitions (hover/pressed/focus/
selection), 160 ms dialog/toast entrances (fade, 4 px rise, 0.98 scale) and
selection toolbar, 800 ms busy spinner, 240 ms maximum slow motion. Reduced
motion makes transitions instant and the spinner static. Charts never
animate. Detail overlay, sidebar, progress menu, and disclosures have no
declared transition in legacy code; preserved as instant and recorded in
each screen's motion inventory as measured-current rather than silently
animated. No list waves, ambient motion, or sound. Every screen writes its
motion inventory before its code and verifies each line in the running app.

**Recorded exceptions and open items.** Selection rows keep the inset
accent line (current product language wins over the general NSH guide
discouragement). The undefined legacy `--control-lg` reference is not
propagated: the progress-menu size becomes a defined token or `ui` variant,
with its value measured from legacy rendering or recorded as a new token
decision. Button pointer cursor vs NSH default cursor is tested natively
in Slice 0/9 and preserved only if platform behavior allows it without
breaking semantics. Detail section order follows current code.

**Accessibility and keyboard.** Every control has role, name, and state.
Keyboard-only journeys are acceptance tests: Command-N capture, Enter opens
focused card, Escape closes dialogs and returns focus, sidebar
`aria-expanded` with persisted choice, chart keyboard pick/crosshair/live
region/Escape (unmeasured in real app at baseline — Slice 6/9 gate), IME
composition in chat input (manual gate), offscreen focus containment.
VoiceOver/keyboard-only Reader selection are unproven at baseline and stay
open until measured in the packaged app; a screen-reader gap remains open
until measured (frame DoD 8). Evidence is the native Accessibility Tree
dump plus screenshots, not DOM assertions.

## 8. Vertical slices and legacy deletion gates

Order follows domain risk (finalization/citations → agent settlement →
tag merge → note revisions → projections), with foundations first. Each
slice ends in its executable check; none advances on a red gate. Legacy
stays runnable repo-side for comparison until its deletion gate; the NSH
app never calls it.

| Slice | Scope | Exit gate (executable) |
| --- | --- | --- |
| 0 Foundations and probes | Pure Rust scaffold from CLI 0.8.1; inspect generated declarations and crate sources; pin crate versions; confirm `virtual_list`, TextView path, subprocess offload, HTTP fetch path, file picker, app menu, vibrancy, single-instance lock, FTS tokenizer; token generation; `ui` control skeleton; dataDir + override config; settings key inventory | `nsh check`, `nsh build`, `nsh test`, `cargo check --all-targets`, `cargo test` green on skeleton; written probe result per unknown (pass, or BLOCKED with the re-decision it forces). No legacy deletion |
| 1 Riskiest core + mode gate | Store open/migrate/backup/rollback (§4); capture→finalize HTML+PDF; Reader blocks; one saved selection; citation verifier; then pi summarize citation end-to-end | Real article + real PDF: normalized hash, block kinds, rune ranges, exact block text asserted; selection round-trips; agent citation resolves to the same normalized range; v4 copy migrates to v5; forced migration failure restores backup; guard mismatch rolls back siblings; citation quote≠blob rejected inside txn; block-range-overflow rejected. **Mode gate:** native text selection (pointer + keyboard), dialogs, focus return, AX roles/names/state from packaged app at legacy fidelity — fail ⇒ stop, re-decide mode with evidence |
| 2 Reading + Library + Today | §3.3 commands; library filters/sort/page-30/saved views; Today projection | Packaged drive: open/progress-50=5000bps/finish/reopen/archive-undo; all library selects; Today manual order/hide/restore/threshold; SQLite `mode=ro` compare vs legacy on same ops |
| 3 Notes, selections, human Tags | Passages/highlights/notes+revisions/links; tag CRUD/rename/assign; selection toolbar Tag/Relation | Notes journey incl. stale-revision rejection returning current content; cited passage opens and marks block; toolbar actions driven in packaged app (baseline gap closed or row stays UNMEASURED→BLOCKED) |
| 4 Agent pi | Disclosure, defaults, summarize v1/v2, chat+selection context, streaming/cancel/identity/timeout/auth/malformed, save-to-note, Copy/Regenerate | Live pi runs vs target model: ok/cancel/failclosed pass with identity evidence; cancel writes no artifact; restart mid-task ⇒ failed/interrupted, no artifact, no auto-retry; in-app spawn proven in packaged app |
| 5 Agent fx + Relations + agent Tags | fx summarize/chat (named change), fx relations, discover relations both agents, merge/undo/audit, delete proposals, >200 tags, overflow | Live fx summarize+chat pass (baseline FAIL row closed by evidence or stays FAIL); relation dismiss→later-version-resuggest; pin/priorities; no-neighbor settles succeeded empty; merge/undo counts restored incl. 1000-assignment seed |
| 6 Timeline + Insights + views complete | Timeline groups/history; Insights totals/charts/tables; chart keyboard | Count parity vs preserved DBs; chart grouping rule verified against DB before encoding; chart pick/crosshair/live-region driven in packaged app |
| 7 Capture completeness | Corpus 20 twice, six anomalies, duplicate/alias, dead/restricted/missing/injection, 100-page PDF, native picker, live public URL (manual) | Corpus import twice = no duplicates, state preserved (127-check equivalent); all six anomaly paths; picker drive PASS or explicit BLOCKED row; live URL manual record or BLOCKED |
| 8 Hardening + performance | Crash fixtures (pending extraction, queued tasks), migration matrix, concurrent-process/single-instance, blob orphans/tmp, 1000-row list recycling/scroll, cold/memory/package compare | Restart matrix green; v1–v4→v5 + refusal + rollback green; quiet-machine perf report with samples/spread/errors/work counts/limiter named; inconclusive stays inconclusive |
| 9 Visual/a11y/responsive pass | Light/dark screenshots at 1320/≤1120/860/760; reduced-motion drive; keyboard-only; IME manual; VoiceOver AX tree; long-title/mixed overflow; cursor decision | Screenshot + AX evidence per width/theme; reduced-motion behavior observed (not CSS-read); row-by-row matrix updated, no NOT_MEASURED counted as pass |

**Exact deletion gates** (each requires the listed evidence at the same
commit, and the frame DoD items it covers):

- **Go domain/store (`internal/domain`, `internal/store`):** delete only
  after Slices 1–6 SQLite parity on preserved DBs plus fresh packaged
  drives PASS, including migration, guard-rollback, and citation-blob
  tests that legacy lacked.
- **Go ingest/extraction:** delete only after Slice 7 corpus/anomaly
  parity PASS, extraction hash equality on corpus fixtures, 100-page PDF
  measured, and picker row PASS or explicitly BLOCKED with an operator
  decision recorded against that row.
- **Pi/fx Go adapters:** delete only after Slices 4–5 live runs (both
  agents, both modes of settlement, cancel, fail-closed identity,
  restart) PASS in the packaged app. Probe harnesses under `.scratch`
  are never production path and are removed from any shipped tree at
  Slice 5 exit.
- **MyGo runtime and React/WebView frontend:** delete only after Slice 9
  screenshot/AX parity across all views including standalone Agent page
  and Insights, and a bundle audit proving the packaged app contains no
  Go/MyGo/React/Node artifacts and spawns none.
- **Legacy MyGo verification driver and `scripts/reader-e2e`:** replace
  only after the native driver replays the same operations with matching
  visible results and normalized SQLite facts (frame DoD 3), including
  the harness scenario that fails at baseline (named change).
- **Nothing is deleted** on the strength of headless tests alone; every
  gate above names a packaged-app, real-database, or real-process check.

## 9. Measured evidence and costs (with limits)

From `decision-table.md`, `live-protocol/report.md`,
`extraction-comparison.md`. Every number keeps its limit attached.

- Storage: schema v5 open, foreign keys on, commit, forced rollback,
  reopen, bounded reads PASS in both modes on the same corpus
  (`reader.db`, HTML, two-page PDF, 1,000 rows, deterministic subprocess).
- Extraction: HTML 1,411 chars identical to legacy; PDF 7,359 chars
  identical after newline normalization. One HTML fixture and one smoke
  PDF only — corpus, anomalies, long/100-page PDF, page locators at scale,
  and picker acceptance remain open. Failed controls kept: readability
  text 1,477 chars without breaks; PDF page-text 4,918 bytes truncated.
- Package/RSS: mixed 51,962,339 bytes / 112,416 KiB median idle RSS;
  pure Rust 33,768,899 bytes / 104,176 KiB. Ranges overlap at the edges
  (mixed RSS 103,968–118,096; rust 97,424–107,552) under high load.
- Cold start: mixed 3.111 s, rust 3.248 s medians on a loaded machine —
  **inconclusive**, no ranking claimed. Legacy packaged baseline was
  0.861 s median with single-sample RSS figures (idle 125,952 KiB);
  final comparison is a Slice 8 quiet-machine measurement, not this.
- Edit loop: mixed TSX hot update 55 ms; pure Rust showed no automatic
  restart within 120 s — an observed absence, not a measured rebuild time.
- UI evidence counts: mixed 14 headless + 8 macOS checks, 6 packaged
  journeys; pure Rust 20 headless + 3 macOS checks, 4 packaged journeys.
  Different check sets; counts are coverage hints, not scores.
- Live protocol: 12/12 cells expected verdicts over real pi 1.8.0 and fx
  0.0.19 processes, target `magpie/dgx-spark/Inkling-2-Mini`, cleanup
  evidence complete, no secret leakage in saved frames. n=1 per cell;
  durations support no ranking; fx first-result (~47–49 ms) is a local
  skill-discovery chunk, pi first-result (~2.3–2.4 s) is first text after
  thinking — different events, per Explain the Number.
- Unproven in both modes: NSH in-app subprocess spawn (sandbox, env),
  timeout/auth/malformed paths, continuous gesture scrolling comparison,
  any full domain migration (this artifact is the design for it).

## 10. Unknowns register (owned by a slice gate, never assumed)

| Unknown | Gate |
| --- | --- |
| Exact 0.8.1 APIs: `virtual_list` props, TextView conversion, dialogs/menus/picker/vibrancy/app-menu surfaces, headless test API | Slice 0 from crate source/generated declarations |
| HTTP fetch transport, redirect/alias canonicalization, retry rules | Slice 0 probe; pinned by Slice 7 anomaly tests |
| In-app spawn of pi/fx, capability entries, fx env (`FX_PROVIDER`/`FX_MODEL`) under sandbox, worker offload form | Slice 0 capability probe; Slice 4 packaged-app proof |
| SQLite crate + FTS5 `porter` tokenizer availability; search parity | Slice 0/1 |
| Current-version pointer rule for failed/pending versions; legacy block paging rule; block order/overlap invariants | Slice 1 parity tests vs legacy write plans |
| Queued-task and pending-extraction crash reconciliation; orphan blob policy beyond counting | Slice 1/4/8 crash fixtures |
| Legacy settings key inventory; tag-delete confirm effect; note draft loss on restart | Slice 0 inventory; Slices 3/5 tests |
| Today projection ordering details; Timeline week rule origin (local vs UTC) | Slice 2/6 vs preserved DBs |
| 100-page PDF timing; live public URL; native picker automation | Slice 7 (manual where automation is impossible) |
| VoiceOver, keyboard-only Reader selection, IME composition, reduced-motion drive, chart keyboard in real app, 860/760 layouts, button cursor | Slice 6/9 packaged drives; rows stay UNMEASURED/BLOCKED until driven |
| Concurrent-process/single-instance mechanism under NSH | Slice 0 probe; Slice 8 test (baseline gap) |
| fx Summary/Chat baseline failure root cause (selection timeout in legacy settings flow) | Slice 5 live fx gate; reproduced-or-fixed with evidence, never silently inherited |

## 11. Rubric self-map

1. **Domain fidelity** — §3 records/state machines mirror schema v5 CHECKs,
   directed relation keys, tag merge audit, note revisions, summary/chat
   citations, task idempotency; §4.3 verifies quotes against blobs.
2. **Single ownership** — §2 boundaries and §6 ownership table: `store`
   owns durable truth, `agent` owns processes, screens own transient
   state; pure Rust removes the bridge/mirror failure mode (§1).
3. **Failure safety** — §4 backup/rollback/idempotent migration, guarded
   pre-commit checks, blob protocol; §6 cancel/restart/fail-closed
   identity; every rule has a named test gate in §8.
4. **Native product fidelity** — §5 extraction parity anchors and rejected
   controls; §7 tokens, controls, motion, layout, a11y from current-code
   inventory with exceptions recorded.
5. **Verification leverage** — §8 gates run the packaged app, read-only
   SQLite comparisons (`mode=ro`, explicit normalization only), real
   Pi/fx processes, corpus fixtures; §9 keeps every number with its limit.
6. **Migration economy** — §8 orders by risk, proves the mode at the
   Slice 1 Reader gate before pages multiply, and deletes each legacy
   subsystem only behind its named evidence. No new schema, no sidecar,
   no fallback runtime at any point.

What this artifact deliberately does not contain: NSH API signatures,
crate versions, legacy settings keys beyond observed evidence, ordering
rules not yet measured, or any claim that a probe result generalizes past
its fixture. Each such item appears above as an unknown with a slice gate.
