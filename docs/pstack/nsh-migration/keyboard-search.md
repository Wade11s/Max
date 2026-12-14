# Library Search and Tag shortcuts

Goal: restore the required Search and Tag keyboard actions with the smallest
complete change. `mod+f` opens Library and focuses Search.
`mod+shift+t` opens the selected item's Details and focuses New tag name.
Search filters existing item title, author, source, and canonical URL
metadata, then resets to the first page. No full-text index. No change to
the saved-view storage shape.

Principles applied this session (leaf skills read in full):
Laziness Protocol (smallest diff that closes the gap) and Foundational
Thinking (name the data shape first) shaped the choice below. Prove It
Works and Test Behavior, Not Implementation shaped verification: tests
drive the public UI and service surface and assert what a user observes.

## Two shapes

### Shape A (chosen): ephemeral metadata query plus direct input refs

```ts
export type ListItemsInput = {
  savedViewId?: string;
  contentType?: string;
  readingState?: string;
  tagId?: string;
  sort?: string;
  offset?: number;
  query?: string; // ephemeral: never persisted, never part of SavedView
};

// service.listItems, inside the existing filter chain, before sort+slice:
const needle = (input.query ?? "").trim().toLowerCase();
(query is rejected as invalid when present and not a string)
item matches when needle === "" or any of
  [title, author, source, canonicalUrl] lowercased includes needle.

// shell focus owners (direct refs, existing setTimeout focus pattern
// already used for the Capture trigger):
let searchInput: InputRef | null = null;
let newTagInput: InputRef | null = null;
// Field gains inputRef passthrough to its Input; LibraryControls and
// TagsPanel forward ref callbacks owned by Shell.

mod+f        -> showView("library"); focus searchInput
mod+shift+t  -> no selection: no-op
                else showView("library"), open Details overlay when
                narrow, reveal + focus newTagInput
```

State owners: `query` lives only in the shell's existing
`libraryFilters` signal (`ListItemsInput`). The service stays stateless
per call. Saved views keep `{contentType, readingState, tagId, sort}`:
`saveCurrentView` does not read `query`, `applySavedView` does not set
it, so applying a saved view clears any active search text by
construction. Pagination reset is the existing contract:
`updateLibraryFilters` calls `reloadItems()`, which pages from offset 0,
and the filtered set is computed before the offset slice, so the offset
counts into the filtered list.

### Shape B (rejected): full-text index plus focus-request state

```ts
// new persisted index collection over normalized body text, maintained
// on capture/refresh, with storage migration and validation
type SearchIndexEntry = { itemId: string; text: string };
type ListItemsInput = { ..., query?: string }; // body-text match
// focus as state: Shell sets focusSearchRequest/focusTagRequest signals;
// LibraryControls/TagsPanel effects consume them on mount and clear them
const searchFocusRequest = signal(0);
```

Rejected. It violates the brief twice (new index, and pressure to persist
`query` with saved views). It also adds a second owner for every item
mutation (capture, refresh, delete must keep the index coherent), a
storage migration, and a request/clear handshake that can fire late or
twice. Shape A reads metadata that already exists on every
`ContentItem`, needs no migration, and matches the required scope
exactly: title, author, source, canonical URL. If body-text search is
ever required, that is a new requirement with its own migration, not a
patch to this one.

## Application menu

The Design Guides require every `keymap` command to appear in the macOS
application menu with its shortcut and enabled state. Smallest native
menu covering all existing app commands plus the two new ones, built in
an `effect` from shell state (`Menu.setApplicationMenu`, `nsh/desktop`):

- App menu: `about`, `hide`, `hideOthers`, `showAll`, `quit` roles.
- File: Capture… (`mod+n`).
- Edit: `undo`, `redo`, `cut`, `copy`, `paste`, `selectAll` roles, then
  Search (`mod+f`). The `selectAll` role keeps its platform shortcut;
  the existing `mod+a` keymap binding (active when not editing) still
  wins for the reader surface, and in a text field the role's key goes
  to the field.
- Item: Toggle Shortlist (`mod+shift+s`, disabled with no snapshot),
  Toggle Archive (`mod+shift+a`, disabled with no snapshot),
  New Tag… (`mod+shift+t`, disabled with no selection).
- Go: Agent (`mod+shift+g`, checked while the Agent view is open).
- Window: `minimize`, `zoom`, `close` roles.

No Settings item (the app has no settings screen), no View or Help menu:
no existing command belongs there, and adding decorative menus would
redesign navigation beyond the smallest change. Menu items and keymap
bindings call the same shell functions, so entry points cannot disagree.

## Motion inventory (recorded before implementation)

Changed screens: Library (search field in LibraryControls) and Details
(New tag name field in TagsPanel, inside the existing Details pane and
narrow overlay). The current visual language is preserved; no new
controls are restyled and no new animation is introduced.

- Press and hover on existing buttons: unchanged, app tokens
  (100ms ease-out control transitions in `ui/Button`). Search and tag
  fields use the existing `ui/Field` styling. Verified in screenshots.
- Focus arrival (Search, New tag name): focus ring appears through the
  existing `focus-visible:` styling in `ui/Field`. No motion added;
  focus movement is instant by design so typing is never delayed.
  Reduced motion: unchanged (no animated change exists to reduce).
- View switch to Library (`mod+f`, `mod+shift+t`): existing instant
  swap of the main pane, as every other nav switch today. No motion
  added. Reduced motion: no change.
- Details overlay opening at narrow widths (`mod+shift+t`): existing
  instant mount, same as the Details button today. No motion added.
  Reduced motion: no change.
- Typing in Search: list rows leave/arrive per keystroke. No enter/exit
  motion: rows update many times while typing, and animating them would
  lag the filter the user is watching. This is a deliberate "no motion"
  line with reason. Reduced motion: no change.
- Loading while filtering: existing busy state on reload; no new
  skeleton or spinner. Reduced motion: no change.
- Glyph/label swaps, selection sliding, drags, live content: none on
  the changed screens beyond what already exists.

Every line above is existing behavior kept, not new behavior: the change
adds two shortcuts that land focus on existing fields, and one filter
predicate. Verification: light and dark real-macOS screenshots of the
focused Search and New tag name controls, plus the finishing-checklist
groups (radius, typography, spacing, alignment, color, hover, pressed,
focus, other states) read off those screenshots. Groups with no change
are reported as unchanged, not re-litigated.

## Verification at ba86598

The parent and a non-author verifier checked the committed result.

- `nsh check` and `nsh build` passed.
- `tools/verify/run_nsh_tests.sh --only 'src/core/service.test.tsx'`
  passed. The saved-view suite also passed.
- `tools/verify/run_nsh_tests.sh --target macos --only macos` passed all
  four files at `.scratch/nsh-migration/runs/nsh-tests/20261214T065739Z-macos`.
  This run covers the wide Search and Tag paths.
- `nsh test App.test.tsx --filter 'narrow Details overlay' -j 1` passed
  at 1000 by 900 points. The independent verifier repeated it twice.
  The test opens the overlay, types into the focused field, and reads the
  new Tag and assignment from a fresh service.
- Comment Sicko returned PASS at `0c483b3`. It found no blocking comment,
  suppression, or dead-path issue. The narrow test landed at `ba86598`.
- The four new screenshots show visible focus in light and dark.

The Refresh test still expects a public-network 404. It returned
`fetch_failed` at this head and at base `6bcd676`. Todo 118 tracks that
pre-existing verification defect. Native menu-bar clicks and VoiceOver
are not claimed as verified.
