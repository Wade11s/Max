# Max Reader design system

## Goal

Help the reader decide what to read, read without distraction, and inspect how the current item connects to earlier reading. The approved design source is Doop Page `Final · Smart base + Kimi inspector` (`QVxoe56Dq2`). It uses M2 for the shell and visual system and M4 for the inspector hierarchy.

The native app keeps English interface copy. Agent output can use another language. Long titles, URLs, and mixed-language text wrap without clipping.

## Foundations

Theme values live in `nsh/theme.json`, which `nsh/nsh.json` names as its theme file. It carries `cssVars.theme` seeds, `cssVars.light`, and `cssVars.dark`. Every value from `my-theme.json` is preserved. App-specific aliases (`canvas`, `panel`, `ink-*`, `primary-tint`, and the rest) are rederived from that palette so no earlier cobalt styling conflicts with the new primary. Components consume semantic NSH tokens. Presentation code does not contain raw color values; the one audited exception is the shadow in `nsh/src/ui/Shadow.ts`, which NSH cannot express as a token and which follows the appearance.

The type scale lives in two tied places that `tools/verify/theme_consistency.py` checks against each other: the `text-*` seeds in `nsh/theme.json`, and `tailwind.fontSize` in `nsh/nsh.json`, which is what the `text-2xs`, `text-sm` and `text-body` classes resolve to. App code uses only those classes and NSH's larger title sizes. There is no numeric type scale in TypeScript, and no `text-xs` or bare `text-sm` in the NSH default sense remains in the sources.

`overlay` is left to `nsh-longbridge`, where it means the modal scrim. Floating surfaces use `popover`, and the scrim uses the app's `backdrop` token. The `duration` seed is declared explicitly at 150, the library default, so control and overlay motion have one tunable value.

`nsh-longbridge` is the styled control layer: Button, Slider, Select, Input, Textarea, Field parts, Dialog parts, Tabs, and Table are imported from it directly. `nsh/src/ui/` holds only app-owned compositions of library parts: the labelled `Field`, `SearchField`, `InspectorTabs`, the `Dialog` layout, the row registry in `RowButton` (`row`, `compact`, `card`, `nav`, `inline`, `chip`, `citation`), the `NavRow` destination, the cards, the app icon registry, and text helpers. Features pick a row layout instead of writing row padding, borders or state colors. `nsh/Gallery.live-entry.tsx` shows every component in every variant, size and state, in light and dark. `nsh/base` remains for `TextView`, the plot, and their types, where the library has no component. Views compose these components and keep domain commands in the existing services.

The target platform is the macOS desktop app. It uses compact pointer controls, keyboard operation, a persistent sidebar, and a detail inspector at wide sizes. The theme sans stack starts with Inter Variable and falls back to the platform UI sans, which is the face that renders today: no sans or mono face is bundled, because those fallbacks are the design. The reader serif is the bundled Source Serif 4, registered under exactly that family name, so it does render.

### Color

Neutral grounds come from `my-theme.json`, with a violet primary at `oklch(56.7% 0.159 275.2)`. `primary-hover`, `primary-ink`, `primary-tint`, `fill-selected`, and `selected` derive from that primary. `danger` follows the theme `destructive`.

- `canvas` and `background` are the main ground.
- `sidebar` is the navigation ground.
- `raised` is the card and input surface.
- `panel` and `card` are inspector surfaces.
- `overlay` and `popover` are floating surfaces.
- `ink`, `ink-secondary`, `ink-muted`, and `ink-subtle` carry text in decreasing emphasis. `ink-subtle` is limited to disabled and placeholder content.
- `hairline` separates regions. `hairline-strong` rings inputs and selected cards.
- `fill-hover`, `fill-selected`, and `fill-active` distinguish interaction states.
- `primary` fills the one primary commit action. `primary-ink` is accent text. `primary-tint` is selected context and Agent provenance.
- `pending` and `pending-tint` communicate extraction and queued states.
- `success` is reserved for verified ready or success states.
- `danger`, `danger-line`, and `danger-tint` are reserved for failures and destructive confirmation.
- `highlight` sits behind saved source selections.

Dark Today, Library, Reader, and inspectors use the same roles. No view copies a dark color value into its own styles.

### Typography

The compact UI uses 13px body copy, 12px metadata, and 11px micro labels. `text-body`, `text-sm`, and `text-2xs` implement those roles, and the library's `text-control` seed keeps its controls on the same scale.

| Role | Target | Use |
| --- | --- | --- |
| Reader title | `text-2xl`, 24px semibold | Reader heading |
| Page title | `text-xl`, 20px semibold | View title |
| Item title | `text-lg`, 18px semibold | Inspector and section titles |
| Row title | `text-body`, 13px medium | Cards and reading rows |
| Reading | `text-base`, 16px / 1.75 | Serif Reader body |
| Body | `text-body`, 13px | Controls and summaries |
| Small | `text-sm`, 12px | Metadata |
| Micro | `text-2xs`, 11px, medium | Type labels and chips |

Identifiers and keyboard hints use the platform monospace face. Numeric columns in Insights and the week strip use `tabular-nums` and end alignment.

### Space and shape

Spacing follows 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, and 64px. The `control-height` seed is 28px and the `radius` seed is 6px, so library controls and their sizes derive from those seeds. Tags use `rounded-sm` (4px), controls `rounded-md` (6px), and cards, panels and overlays `rounded-lg` (8px). Dialogs and other library popups keep the library's radius, derived from the same 6px seed. Borders are hairlines. Shadows belong to overlays, not cards, and the one app shadow darkens with the appearance.

Control hover, selection and overlay motion use the `duration` seed, 150ms, which the library derives its fast and slow durations from. Reduced motion removes these transitions. Nothing animates on mount: content that appears does so in place.

Navigation icons are Lucide glyphs from `nsh-icon-lucide`, drawn through the one static registry in `nsh/src/ui/Icon.tsx` at one 14pt size. `size` and `label` are exposed so a standalone icon keeps the scale and gets an accessible name. No local SVG icon files remain, and no icon is looked up at run time.

## Shell and responsive layout

The desktop shell has three regions above 1120px:

- A fixed 216px sidebar.
- A fluid main region.
- A fixed 344px inspector when the current view has a selected item.

The system title bar is hidden. The app draws its own 38pt bar with the window controls' inset from `titleBar()`, a drag region, the Max Reader identity on the sidebar ground, and the local-storage note on the content ground. The sidebar's destinations scroll in their own region, and exactly one destination is selected at a time: Tags counts as a destination, not a second selection over Library. Page chrome (header, toolbar, rows, footer) shares a 16pt content inset, and the two list-detail side panes (Notes, Agent) share the 288pt `w-72` step.

The sidebar contains Max Reader identity, Capture, PDF capture, Search, Today, Inbox, Timeline, Library, Notes, Pinned saved views, More, Tags, Review, Agent, and the local-storage footer. Existing test identifiers remain on their original commands.

Below 1120px the inspector leaves the shell. Details open as a longbridge `Sheet` at the right edge: backdrop, Escape to dismiss, focus moved into the panel and returned on close. All commands remain reachable.

Today uses compact rows. Inbox uses the same row language with failure-first details. Library uses a two-column decision-card grid when space permits. Reader uses a centered 34em measure. Notes uses a collection page with linked source context.

## Components

### Navigation and page frames

Page headers align title, metadata, and page-level actions on shared spines. Section labels are small and quiet. Navigation counts use metadata emphasis. The current destination uses `fill-selected`, an accent marker, and accessible selected state.

### Reading rows and decision cards

Rows show reading state, full title, source, type, reading time or progress, tags, and relation counts when those values exist. Selected rows use `fill-selected` and an inset accent line. Cards add a bounded summary and keep secondary commands off the card. Full titles wrap.

### Inspector

`DetailPane` owns `InspectorTab`. It resets to `summary` when the selected item changes. The selected-item header contains the title, source and state metadata, followed by Summary, Chat, Relations, Notes, and Tags tabs. Tab content keeps one task in view instead of stacking all tasks into a long scroll.

Summary and Chat show selected context, citations, Agent and model identity, running state, cancellation, failure, and retry. Relations show type, target, rationale, provenance, and evidence. Notes keep Markdown editing and passage links. Tags keep provenance, merge undo, audit, and confirmed deletion.

Extraction failure replaces Summary evidence and relations with the failure and recovery path. Existing readable versions remain available after a failed refresh.

### Reader

The Reader header keeps title, source metadata, quiet progress, Finish read, and Skimmed visible. Secondary commands remain available through their existing controls. The selection toolbar docks at the bottom of the reading region and contains Highlight, Tag, Note, Ask Agent, and Relation actions where the native command path supports them. Existing save-selection and save-Agent-citation commands remain intact.

### Notes

The Notes page lists notes across items, newest first. Each row names its source item and URL. The item inspector continues to edit notes through the existing bounded `NotesSnapshot`. Agent revisions remain visible as revisions and source-linked content. Storage and editing semantics do not change.

### Feedback and states

Reversible completed actions use the existing status and undo paths. Failures remain next to the affected task. Capture and destructive confirmation use Dialog behavior. Empty states explain the next action. Loading text represents real loading. Agent tasks expose queued, running, success, failure, cancellation, and interruption.

## Motion inventory

| Screen or component | State change | Native treatment |
| --- | --- | --- |
| Sidebar | Hover, press, current destination | 150ms background and foreground color transition, no layout movement |
| Today and Inbox | Row hover, selection, busy action | 150ms wash change, disabled opacity, stable row geometry |
| Library | Card selection and filter change | 150ms border and wash change, content updates in place |
| Inspector | Tab selection and selected-item change | 150ms tab color transition, content updates in place, no lateral slide |
| Reader | Progress, selection, finish actions | Existing progress control, 150ms control state change, stable 34em measure |
| Selection toolbar | Selection appears or clears | Bottom-docked above the reading column, content updates in place, no mount animation |
| Capture and confirmation | Open, validation, close | Existing Dialog motion and focus return, no custom animated container |
| Toast and status | Reversible action completes | Existing overlay fade, persistent failures do not auto-dismiss |
| All screens | Reduced motion | `motion-reduce:transition-none`, instant content updates, no required motion |

## Verification

Headless tests prove behavior only. The real packaged app supplies light and dark evidence at 1440×900 and 960×600. `tools/verify/final_ui_replica.sh` runs the focused checks and stores logs and screenshots under `docs/pstack/ui-final-replica/evidence/`.

Visual review checks radius, typography, spacing, alignment, color, hover, pressed, focus, loading, empty, error, and reduced-motion states. Native font metrics, AppKit window chrome, menu behavior, and overlay geometry are reported as platform differences rather than hidden by copied colors.
