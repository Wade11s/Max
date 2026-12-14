# Pure TypeScript reading and notes API

Goal. Reading transitions, Today, Timeline, Insights, and Notes run in the pure TypeScript core (`nsh/src/core/service.ts`, behind the existing call shapes in `nsh/src/api/reader-core.ts`), so the shell's calls stop returning `not_implemented`. No Rust, sidecar, or invented data. This builds on `ts-slice1-api.md` and `data-contract.md`.

## Operations

All of these now delegate to `ReaderService` instead of failing closed:

```ts
readingCommand({ action: "open" | "progress" | "finish" | "reopen" | "archive" | "shortlist" | "plan" | "triage" }): Promise<ReaderSnapshot>
todaySnapshot(): Promise<TodaySnapshot>
moveTodayItem(itemId, delta: -1 | 1): Promise<TodaySnapshot>
hideTodayItem(itemId): Promise<TodaySnapshot>
unhideTodayItem(itemId): Promise<TodaySnapshot>
timelineSnapshot(mode: "acquisition" | "completion", weeks?, cursor?): Promise<TimelineSnapshot>
insightsSnapshot(): Promise<InsightsSnapshot>
saveNote(input): Promise<Note>
notesSnapshot(contentId): Promise<NotesSnapshot>
linkNoteToPassage(input): Promise<NotesSnapshot>
```

Every write goes through one serialized `GenerationStore.transact` (inside the service queue). A transition that throws inside the mutator discards the whole draft: no field change, no event, no new generation. Errors are `CoreError` with codes `invalid`, `conflict`, or `not_found`, matching the legacy Rust core.

## Reading transitions

Reading is one discriminated `ReadingAction` union over a transition table (`READING_TRANSITIONS` in `service.ts`), not scattered conditionals. Every successful action stamps `updatedAtMs` and appends exactly one `ReadingEvent` whose snapshot fields (`state`, `completionKind`, `progressBps`, `archived`, `shortlisted`) are taken after the transition.

| Action | Effect | Fails closed |
| --- | --- | --- |
| `open` | `unread` becomes `reading`; `lastOpenedAtMs` set; triaged if untriaged | unknown item `not_found` |
| `progress` | `progressBps` set (state unchanged) | missing, non-integer, or outside `0..10000`: `invalid` |
| `finish` | state `finished`, kind `read` (default) or `skimmed`, `completedAtMs` set, progress `10000`, triaged | already finished: `conflict`; other kinds: `invalid` |
| `reopen` | state `reading`, completion kind cleared, `completedAtMs` null (progress kept) | not finished: `conflict` |
| `archive` | `archived` defaults true: sets `archivedAtMs` once and triages; false clears it | repeats with true keep the first timestamp but still append the event |
| `shortlist` | `shortlisted` defaults true: sets `shortlistedAtMs` once and triages; false clears it | same timestamp rule as archive |
| `plan` | `plannedForMs` set; `null` or omitted clears it | non-integer: `invalid` |
| `triage` | sets `triagedAtMs` once | repeats keep the first timestamp |

An action value outside the union (only reachable from untyped callers) is `invalid` and writes nothing.

## Today

Candidates, in order, each bounded to 201 rows before dedupe:

1. Continue: `readingState === "reading"` with `lastOpenedAtMs` set, newest opened first (content id descending on ties), source `continue`.
2. Shortlist: `shortlistedAtMs` set and not archived, newest acquired first, source `shortlist`.

Manual overrides (`todayOverrides`) come first, sorted by position then content id (bounded to 201), skipping overrides whose item is no longer a candidate. Unplaced candidates follow in candidate order. A finished but shortlisted item therefore stays in Today as a `shortlist` entry, matching the legacy query. Visible entries also carry `reason: ""` and `recommendationId: null`; `totalMinutes` sums `ceil(normalizedSize / 1200)` (minimum 1) over visible entries only. Hidden entries are returned separately in `hidden`.

- `moveTodayItem` validates the delta (`-1` or `1`, else `invalid`), then swaps with the next visible slot, skipping hidden ones. If the item is not a visible slot, or no visible slot exists in that direction, it returns the current snapshot with no write.
- `hideTodayItem` requires a candidate slot (`not_found` otherwise), is a no-op when already hidden, and otherwise saves the order.
- `unhideTodayItem` requires an override row (`not_found` otherwise), clears `hiddenAtMs`, and keeps the stored position.
- Saving an order materializes one override per current slot (positions `0..n-1`), preserves an existing hidden timestamp, and deletes overrides for items no longer in the sequence. Order size is bounded to `1..5000`.

Agent recommendations stay a separate `recommendations` list. This slice does not surface them in Today, so the projection returns `[]` rather than deriving them. `staleDays` reads the `review.stale_days` setting with the legacy 1..365 validation and falls back to `30` when the row is absent or invalid.

Deviation from the legacy Rust projection: unplaced candidates keep candidate-query order here. Rust collected candidates in a `BTreeMap`, which emitted unplaced candidates by content id instead.

## Timeline

Weeks start on Monday (UTC). `weeks` of `0` or omitted means 8; any other value outside integer `1..26` is `invalid`. The window is `[weekStart(now) - 7*(weeks-1) days, weekStart(now) + 7 days)`, and every week in the window is present zero-filled.

- Acquisition: items acquired in the window, ordered by acquired time then content id, bounded to 5001 rows, grouped into days. A day's `remaining` counts items that are neither finished nor archived. Days appear only when they hold entries.
- Completion: `finish` events in the window, newest first (event id descending on ties), paged at 100 rows. `nextCursor` is `"<atMs>:<eventId>"` of the last returned row, and a cursor resumes strictly after that row. Malformed cursors are `invalid`. Weeks stay zero-filled in this mode.

Deviation from the legacy Rust projection: Rust set the cursor from the first unreturned row, which the strict keyset filter then skipped, dropping one history entry at every page boundary. The cursor here names the last returned row, so pages neither overlap nor drop rows.

## Insights

Twelve weekly rows starting eleven weeks before the current Monday-start week. `saved` counts items by acquisition week in the window; `read` and `skimmed` count `finish` events by completion kind (other kinds ignored). `ages` has five buckets over unfinished, unarchived items by age at `nowMs`: under 1, 7, 30, and 90 days, then the remainder. An age exactly on a threshold falls into the next bucket.

## Notes

- Create (`noteId` absent or null): revision 1 with a revision record (parent 0, origin `human`). An `expectedRevision` on create is `invalid`; a missing content item is `not_found`. Empty title and markdown together is `invalid`.
- Edit: `expectedRevision` is required (`invalid` when absent or non-integer), must equal the current revision (`conflict` otherwise), and cannot move the note to another item (`conflict`). A successful edit increments the revision, updates `updatedAtMs`, and appends a revision record chained to its parent. Editing a missing note is `not_found`.
- `notesSnapshot(contentId)` parses the id and returns at most 50 notes (newest updated first, then id descending) and at most 200 links (note id, then resource id ascending), each with a `hasMore` flag computed by fetching one extra row. Links are those whose note belongs to the item. A well-formed unknown item returns empty lists, not an error. Non-anchor links are presented as `kind: "content"` with `contentId` equal to the linked resource, matching the legacy Go read path.
- `linkNoteToPassage` takes no quote text. It finds the stored passage by exact coordinates (item, version, block, start rune, end rune), copies `quote`, page, and kind (`passage.kind` when the offline merge preserved one, else `passage`) from that record, and links the note to the passage's resource. Re-linking the same pair is idempotent, including no generation write. Missing note or passage is `not_found`. The returned snapshot is for the note's content item, as in Rust.

## Not implemented

Nothing in this slice returns `not_implemented` any more. Agent recommendations now have a preserved `readingRecommendations` collection, but the Today projection still returns its `recommendations` list as `[]`; that UI gap is recorded in the equivalence matrix. `review.staleDays` is read from settings, not fixed at 30.

## Verification

Each file was run on its own under a scratch `HOME` whose data directory is the granted `Library/Application Support/Max Reader` path, with the measured PDF fixture copied in:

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
nsh test src/core/reading-notes.test.tsx
```

Outputs are recorded in the task report. This verifies the core and API layers only, not the packaged app or a corpus run.
