# Final Doop UI replica in Max Reader

## Goal

Replicate the approved Doop Page `Final · Smart base + Kimi inspector` in the native NSH app as closely as the platform allows. The smallest change is a new worktree on branch `ui/final-replica`, using the existing NSH stack and current domain services. Keep behavior and stored data semantics unchanged except for read-only queries needed by the Inbox and Notes pages.

Reference:

- Doop Page: http://localhost:4300/c/TAYXaP6Y9t?page=QVxoe56Dq2
- Prototype: http://localhost:4300/c/TAYXaP6Y9t/proto?page=QVxoe56Dq2
- Synthesis: `docs/pstack/ui-redesign-doop/synthesis.md`
- Current design: `DESIGN.md`
- Verification skill: `.agents/skills/verify-reader/SKILL.md`

## Visual target

Use M2 as the base and M4 as the inspector reference.

- 216px left sidebar with Max identity, Capture, Search, Today, Inbox, Timeline, Library, Notes, Pinned, More, Tags, Review, and local-storage footer.
- 344px right inspector with selected-item header, status chips, and Summary / Chat / Relations / Notes / Tags tabs.
- Neutral M2 palette, cobalt accent, 13px UI, 30px controls, hairline borders, compact rows and cards.
- Reader uses a 34em measure, serif reading face, quiet progress, split Finish read and Skimmed actions, and a bottom-docked selection toolbar.
- Today includes a compact weekly strip and separates Continue Reading, Shortlist, Agent recommendations, and Hidden.
- Inbox uses compact rows, failure-first details, duplicate handling, and keyboard hints.
- Library uses decision cards, filters, saved views, relation counts, and the shared inspector.
- Notes uses Markdown, passage links, and Agent revision diffs.
- Agent Summary and Chat keep citations, model identity, cancellation, failure, and retry states visible.
- Relations show type, target, rationale, and evidence. Tags keep provenance, merge undo, audit, and confirmed deletion.
- Dark and narrow variants must follow the final Page.

## Data shape and module boundaries

Name these types before writing logic.

```ts
type InspectorTab = "summary" | "chat" | "relations" | "notes" | "tags";
type ShellView = "library" | "today" | "inbox" | "timeline" | "notes" | "insights" | "agent";
type NoteListItem = Note & {
  contentTitle: string;
  sourceUrl: string;
};
type NotesOverview = {
  notes: NoteListItem[];
  hasMore: boolean;
};
```

Rules:

- `DetailPane` owns the `InspectorTab` signal. Reset it to `summary` when the selected item changes.
- `Shell` owns the `ShellView` signal and the Inbox and Notes query state.
- Extend `ListItemsInput` with `triaged?: boolean`. Filter in `ReaderService.listItems` when supplied. This is a read-only query extension.
- Add `ReaderService.notesOverview()` and an API wrapper. Return notes across items with `contentTitle` and `sourceUrl`, newest first, using the existing note cap. Do not change note storage or editing.
- Reuse existing `TodaySnapshot`, `ReaderSnapshot`, `NotesSnapshot`, `Relation`, `Tag`, and Agent types.
- Add focused UI components under `nsh/src/ui/` for inspector tabs, context cards, citation cards, relation evidence, week strip, and selection toolbar. Compose feature views from these components.
- Do not add a framework, dependency, global store, or parallel design system.

## Scope

Allowed:

- `nsh/nsh.json` theme tokens.
- `nsh/src/ui/**`.
- `nsh/src/views/**`.
- `nsh/src/shell.tsx`.
- `nsh/src/api/types.ts`, `nsh/src/api/reader-core.ts`, `nsh/src/core/types.ts`, `nsh/src/core/service.ts` only for the two read-only query extensions and their tests.
- `nsh/App*.test.tsx`, `nsh/.macos/**`, and focused core/API tests.
- `DESIGN.md`.
- `docs/pstack/ui-final-replica/**`.

Out of scope:

- Capture, extraction, reading commands, Agent execution, relations, tags, notes, storage, migrations, and provider behavior beyond the read-only query extensions.
- New product features, accounts, sync, or dependencies.
- Changes to the main checkout or other worktrees.

Preserve every existing `testID`, accessibility label, role, and visible control text referenced by `tools/verify/**`, `.agents/skills/verify-reader/**`, and tests. Add new selectors for new controls. Do not weaken behavior assertions.

## Implementation sequence

1. Update theme tokens and `DESIGN.md` to the final M2 system.
2. Add the read-only Inbox and Notes queries with focused tests.
3. Add the shared final UI components.
4. Rebuild the shell navigation and page frames.
5. Convert `DetailPane` to the task-tabbed inspector.
6. Apply the final visual system to Today, Inbox, Timeline, Library, Notes, Reader, Agent, Relations, Tags, Insights, capture, and states.
7. Add dark Today and Library frames in the real app theme, not copied color overrides.
8. Run checks after each unit and commit each verified unit.

## Verify

Run from the worktree root unless stated otherwise.

```sh
cd nsh
nsh check
nsh build
nsh test
```

Then run the repository verification drivers:

```sh
tools/verify/run_nsh_tests.sh --only App.test
tools/verify/run_nsh_tests.sh --only App.agent
tools/verify/run_nsh_tests.sh --only App.tags-relations
tools/verify/run_nsh_tests.sh --target macos --only App.visual
```

Also run the focused core/API tests for the new queries. Use `.agents/skills/verify-reader/SKILL.md` for any packaged visual or real-app evidence. Never point a driver at real user data.

Before reporting, inspect the real native window in light and dark at 1440x900 and 960x600. Capture screenshots under `docs/pstack/ui-final-replica/evidence/`. Compare them with the Doop final Page. Report exact differences caused by native platform constraints.

## Report

```text
PASS | ISSUES | BLOCKED
Changed: <paths and what changed>
Verified: <command, output, and evidence paths>
Unverified: <what could not be checked and why>
Commits: <ordered commit list>
```

Report every proven defect. Do not claim visual parity from headless tests alone.
