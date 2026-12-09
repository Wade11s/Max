# Linear reference

Captured 2026-12-08 from the public marketing site `https://linear.app/` (also `/features`, `/method`) with headless Google Chrome 158.0.8127.36, viewport 1440 x 900, device scale 2. The capture scripts and raw output live in `.scratch/linear-ref/` (gitignored): `capture.mjs` and `computed.json`, `capture_light.mjs` and `computed-forced.json`, `capture_interactions.mjs` and `interactions.json`, `capture_timing.mjs` and `timing.json`, and the stylesheets in `css/`.

The stylesheets are minified to one or two lines, so a source is a file plus a character offset (`DtAbY9u_.css@11588`), not a line number. "Computed" means `getComputedStyle` on the live page.

The values in DESIGN.md's token table were not used as a source here.

## What was not collected

| Item | Reason |
| --- | --- |
| Logged-in product (issue list, sidebar, detail panel, command menu, dialogs) | Needs the user's Linear account. No credentials were requested for reversible research. Product row height, list density, sidebar width, and dialog styling below come from the marketing site only. |
| Dialog open and close | The marketing site has no dialog reachable without signing in. |
| Panel expand and collapse | No such control on the pages captured. |
| Popover or menu open | The header menu probe found no popover panel (`interactions.json`, case `open-header-menu`). |
| List selection | The marketing site has no selectable list. |
| Light theme through `prefers-color-scheme` | The site ignores it: `colorScheme` stays `dark` under an emulated light scheme (`computed.json`). Light values below come from forcing `data-theme=light`, which the site's own CSS defines. |
| Scrollbar styling | Not captured. |

## Color

Source for every row: `css/DtAbY9u_.css`, under `[data-theme=dark]` and `[data-theme=light]` (offsets near 9985 to 17050). Values are computed with the attribute forced on `html` and `body` (`computed-forced.json`). 44 of 58 `--color-*` tokens differ between the themes.

| Token | Dark | Light | Dark offset |
| --- | --- | --- | --- |
| `--color-bg-marketing` | `#010102` | not set | `@10373` |
| `--color-bg-primary` | `#08090a` | `#fff` | `@10259` |
| `--color-bg-level-0` | `#08090a` | `#fff` | `@11561` |
| `--color-bg-level-1` | `#0f1011` | `#f8f8f8` | `@11588` |
| `--color-bg-level-2` | `#141516` | `#f4f4f4` | `@11615` |
| `--color-bg-level-3` | `#191a1b` | `#f0f0f0` | `@11642` |
| `--color-bg-panel` | `#0f1011` | not set | `@10462` |
| `--color-bg-secondary` | `#1c1c1f` | `#f9f8f9` | `@10286` |
| `--color-bg-tertiary` | `#232326` | `#f4f2f4` | `@10315` |
| `--color-bg-translucent` | `#ffffff0d` | not captured | `@10402` |
| `--color-border-primary` | `#23252a` | `#e9e8ea` | `@10487` |
| `--color-border-secondary` | `#34343a` | `#e4e2e4` | `@10518` |
| `--color-border-tertiary` | `#3e3e44` | not captured | `@10551` |
| `--color-border-translucent` | `#ffffff0d` | `#0000000d` | `@10583` |
| `--color-border-translucent-strong` | `#ffffff14` | not captured | `@10620` |
| `--color-line-primary` | `#37393a` | `#d4d4d6` | `@11693` |
| `--color-line-secondary` | `#202122` | `#eaeaeb` | `@11722` |
| `--color-line-tertiary` | `#18191a` | `#f0f0f0` | `@11753` |
| `--color-text-primary` | `#f7f8f8` | `#282a30` | `@10664` |
| `--color-text-secondary` | `#d0d6e0` | `#3c4149` | `@10693` |
| `--color-text-tertiary` | `#8a8f98` | `#6f6e77` | `@10724` |
| `--color-text-quaternary` | `#62666d` | `#86848d` | `@10754` |
| `--color-accent` | `#7170ff` | `#7170ff` | `@11955` |
| `--color-accent-hover` | `#828fff` | `#8989f0` | `@11978` |
| `--color-accent-tint` | `#18182f` | `#f1f1ff` | `@12007` |
| `--color-brand-bg` | `#5e6ad2` | `#7070ff` | `@10839` |
| `--color-indigo` | `#5e6ad2` | same | `@5981` |

Observed use on the home page (computed): body background `rgb(8, 9, 10)`, primary text `rgb(247, 248, 248)`, secondary headings and body copy `rgb(138, 143, 152)` (text-tertiary). The accent appears on almost nothing outside the brand mark; buttons are neutral.

## Typography

Font family, computed on `body`: `"Inter Variable", "SF Pro Display", -apple-system, "system-ui", "Segoe UI", Roboto, ...`. Linear ships Inter as a web font; the system font is a fallback. No CJK family appears in the stack.

Size tokens (`DtAbY9u_.css@6446` to `@6787`):

| Token | Value |
| --- | --- |
| `--font-size-micro` | `.6875rem` (11px) |
| `--font-size-mini` | `.75rem` (12px) |
| `--font-size-small` | `.8125rem` (13px) |
| `--font-size-regular` | `.9375rem` (15px) |
| `--font-size-large` | `1.125rem` (18px) |
| `--font-size-title3` | `1.25rem` (20px) |
| `--font-size-title2` | `1.5rem` (24px) |
| `--font-size-title1` | `2.25rem` (36px) |

Weight tokens (`@3935` to `@4036`): light 300, normal 400, medium 510, semibold 590, bold 680. These are variable-font weights, not the 500 and 600 steps.

Computed elements on the home page, dark:

| Element | Size / line height | Weight | Letter spacing |
| --- | --- | --- | --- |
| `body` | 16px / 24px | 400 | normal |
| `h1` | 64px / 64px | 510 | -1.408px (-0.022em) |
| `h2` | 48px / 48px | 510 | -1.056px (-0.022em) |
| `main p` | 15px / 24px | 400 | -0.165px (-0.011em) |
| button | 13px / 19.5px | 400 | normal |

Editor tokens, computed: `--editor-line-height: 1.6`, `--editor-letter-spacing: -.00666667em`, `--editor-block-spacing: 1rem`.

`tabular-nums` or `font-feature-settings` on numbers: not observed on the captured elements.

## Space and layout

Computed on the home page: `--page-inset: 32px`, `--page-padding-block: 64px`, `--page-padding-inline: 24px`, `--page-max-width: 1024px`, `--homepage-outer-padding: 46px`, `--header-height: 72px` (`CtZpBDKg.css@174`).

No spacing scale token (`--space-*`) was found. Product spacing was not collected (see above).

## Radius

`DtAbY9u_.css@3017` to `@3154`: 4, 6, 8, 12, 16, 24, 32px, `--radius-rounded: 9999px`, `--radius-circle: 50%`. Computed: nav links 6px, buttons 9999px (pill), cards 9px.

## Border and hairline

Cards, computed: border color `rgba(255, 255, 255, 0.08)` and `box-shadow: rgba(0, 0, 0, 0.2) 0px 0px 0px 1px`. The card edge is a translucent 1px line plus a 1px dark ring, not an opaque gray border.

## Shadow and blur

`DtAbY9u_.css@4465` to `@4603`:

| Token | Value |
| --- | --- |
| `--shadow-none` | `0px 0px 0px transparent` |
| `--shadow-low` | `0px 2px 4px #0000001a` |
| `--shadow-medium` | `0px 4px 24px #0003` |
| `--shadow-high` | `0px 7px 32px #00000059` |

Header: `--header-bg: #0b0b0bcc`, `--header-blur: 20px` (`@1957`), `--header-border: #ffffff14`.

## Focus

`--focus-ring-color: var(--color-indigo)`, `--focus-ring-offset: 2px`, `--focus-ring-outline: var(--focus-ring-width) solid var(--focus-ring-color)`. The width is declared `2px` in two places and `1px` in a later block of `DtAbY9u_.css`; the computed value is `1px`. A second rule sets `--focus-ring-color: #0006`. Computed `--focus-ring-color` on the home page: `#5e69d1`.

## Motion

Easing tokens (`DtAbY9u_.css@4940` to `@5780`) are the standard Penner set: `--ease-out-quad: cubic-bezier(.25, .46, .45, .94)`, `--ease-out-cubic`, `--ease-out-quart: cubic-bezier(.165, .84, .44, 1)`, `--ease-out-expo`, `--ease-in-out-*`, and the `ease-in-*` set.

Transition durations on the home page, counted over every element with a non-zero transition (`computed.json`): `0.1s` 268, `0.16s` 41 (and 26 with two properties), `0.7s` 30, `0.4s` 24, `0.15s` 8, `0.2s` 7.

Easings, same count: `cubic-bezier(0.25, 0.46, 0.45, 0.94)` (ease-out-quad) 267, `ease` 51, `cubic-bezier(0.32, 0.72, 0, 1)` 30, `ease-out` 24, `cubic-bezier(0.165, 0.84, 0.44, 1)` (ease-out-quart) 6. The 0.7s and 0.4s transitions pair with the slower curves; they belong to marketing reveals, not controls.

The component layer uses `--editor-toolbar-fade-duration: 40ms`.

## Interactions

Measured in-page with `requestAnimationFrame` sampling (`timing.json`, one run).

| Interaction | Change | Timing |
| --- | --- | --- |
| Pill button hover | color `rgb(138, 143, 152)` to `rgb(247, 248, 248)`; background transparent to `rgba(255, 255, 255, 0.08)` | declared `0.1s` ease-out-quad on `color, background`; measured settle about 67ms over 5 frames after the hover landed. One run. |
| Nav link hover | no computed change | `transition: 0s` |
| Card hover | no computed change | not applicable |

Screenshot frames were tried first and rejected as a timing source: the button already matched its final state in the 40ms frame, because a 2x screenshot takes longer than the gap between frames.

## What this means for Max Reader

These are observations to weigh, not decisions.

- Hierarchy comes from four dark surface steps about 1 to 2 percent apart in lightness (`#08090a`, `#0f1011`, `#141516`, `#191a1b`) and translucent borders, not from shadow.
- Hover on controls is a neutral 8 percent white wash plus text brightening in 100ms. The accent is held back for focus and brand.
- Weights are variable-font steps 510 and 590. The system font on macOS (SF Pro) is also variable, so these weights may render; the spike and arena must check.
- Linear's font stack has no CJK fallback. Max Reader needs PingFang SC in its stack. That is a deliberate difference.

## Product capture, 2026-12-09 (logged-in workspace)

Captured from the logged-in Linear product (workspace `wade11`) through ego lite 0.6.4.33 (`ego-browser nodejs`, task space 5), viewport 1440 x 900 at device scale 2, dark theme. Scripts and raw output live in `.scratch/ui-polish/linear/` (gitignored). Every value below is computed on the live page unless it says otherwise. Sources are `<file>.json` plus the key path. Motion values come from `document.getAnimations()` sampled every rAF frame (`arm()` in `capture-interactions.mjs`).

The objects created during this capture are listed in `linear-ledger.tsv` with their deletion result.

### Product tokens (`computed-base.json` -> `issues.rootVars`)

| Token | Value |
| --- | --- |
| `--bg-sidebar-color` / `--bg-color` | `lch(2.595% 0.4 272)` (`#09090a`) |
| `--color-bg-primary` (content) | `lch(5.52% 0.4 272)` |
| `--color-bg-secondary` / `tertiary` / `quaternary` | `lch(7.32 0.85)`, `lch(8.22 1.3)`, `lch(9.345 0.85)` |
| `--color-border-primary` / `secondary` / `tertiary` | `lch(9.84 1.48)`, `lch(14.16 1.48)`, `lch(16.32 1.48)` |
| `--color-text-primary` / `secondary` / `tertiary` / `quaternary` | `lch(100 0)`, `lch(90.45 1.2)`, `lch(61.80 1.2)`, `lch(36.98 1.2)` |
| `--focus-ring-outline` | `1px solid #5e69d1` |
| `--selection-bg-active` | `color-mix(in srgb, #5e69d1 40%, transparent)` |
| `--control-border-radius` | `8px` |
| `--inline-chip-border-width` | `0.5px` |
| `--font-weight-normal` / `medium` / `semibold` | 450 / 500 / 600 (product; marketing uses 510 / 590) |
| `--speed-quickTransition` / `regular` / `slow` | 100 / 250 / 350ms |
| `--speed-highlightFadeIn` / `FadeOut` | 0s / 150ms |
| `--ease-out-quad` | `cubic-bezier(.25, .46, .45, .94)` |

### List rows (`computed-base.json` -> `issues.row0Children`, `project-chart.json` -> `fillHover`)

- Row height 44px. Issue key 13px / 450 / tertiary, letter spacing -0.26px. Title 13px / 500 / primary. Chips and date 12px / 450 / tertiary.
- The hover fill is the row anchor's `::before`, which goes from transparent to `--color-bg-quaternary` with an 8px radius. It snaps in at 0s, and the anchor's color transition fades out at 150ms.
- Hover-only inline action: a selection checkbox at the row's left edge goes from opacity 0 to 1 on hover (`hover-charts.json`, `shots/row-hover.png`). No other row action appears on hover.

### Keyboard and focus (`interactions.json`)

- `j` / `k` / `ArrowDown` move DOM focus between row anchors. There is no separate selection state (`aria-selected` absent).
- `Enter` opens the issue as a route, with a 100ms `ease-in` opacity transition. `Escape` returns to the list with a 150ms `ease` opacity transition, and focus returns to the same row.
- `c` opens the create dialog, a full-viewport layer, with a 400ms spring (a `linear()` easing). `Escape` on the empty dialog closes it with a 280ms spring, and nothing is created. Focus then lands on the header `New issue` button, not the row that had focus. That is a small Linear inconsistency.
- `[` collapses the sidebar with a 300ms `ease` on `max-width` and `margin-left`, and `[` again restores it (`sidebarRestored: 232`).

### Empty and error states

- Cycles with none: one plain sentence, `This team has no cycles.`, with no illustration (`hover-charts.json` -> `routes.cycles`).
- Error states: not collected. No safe way to force a network or server error in the user's workspace.

### Charts (`canvas-chart.json`, `shots/project-overview.png`, `shots/project-chart-hover2.png`)

- Project progress is the only chart in this workspace. It is three stacked `<canvas>` layers at 363 x 200 CSS px. There is no SVG, no `aria-label`, and no data table, so the chart is invisible to assistive technology.
- Palette (sampled pixels): completed `#5e6ad2` is the single accent series, drawn as a filled area with a gradient to transparent. Scope is neutral `rgb(92,93,95)`. Started is `rgb(240,191,0)`. The baseline is `rgb(47,48,51)`.
- No y-axis and no gridlines. The x-axis has two labels only, start and today, at 12px / 450 / tertiary.
- The legend sits above the chart: a square swatch, a label at 12px / 500 / tertiary, and a value at 12px / 500 / primary with `tabular-nums`.
- Hover draws a dashed vertical crosshair, and the value shows as a chip on the x-axis (`Nov 7 · 0`), not a floating tooltip.
- Insights: not collected. No Insights entry point is reachable on this plan (`insightsLinks: []`).
- Cycle burn-up: not collected. The team has no cycles.
- Empty data and chart motion: not collected. No project has zero scope, and the chart showed no entry animation (`getAnimations()` empty on load).

### Agent chat (`agent-read.json`, `agent-stream.json`, `agent-final.json`)

- Placement: Agent is a full-page route (`/agent`), and a persistent `Agent` button sits in the bottom bar. The content column is 845px max, centred.
- User message: right-aligned bubble, `max-width: 75%`, background `lch(13.86 1.04 272)`, 8px radius, 8px / 12px padding, text 15px / 450 / 24px.
- Agent reply: unboxed text at 15px / 450 / 24px, `lch(90.8)`. No avatar, no role label.
- Input: 10px radius box, background `lch(11.03 1.3 272)`, 12px padding, placeholder `Ask Linear…` (first message) and `Reply...` (thread). Multi-line, with an attach `+` and a round 24px send button with an accent fill.
- Submit: the send button becomes a `Stop responding` square 167ms after Enter (`stream1.stopSeenAt`).
- Running: one plain plan sentence, then the current step label in tertiary (`shots/agent-streaming.png`).
- Done: steps collapse into `Worked for 8 seconds ▸`, 15px / 450 / tertiary, as a disclosure. The answer follows as plain text.
- References: inline issue keys as links tinted `lch(80 80 288)`. No separate citation block or quote.
- Per-message actions: Copy, Edit (own message), Reply. No regenerate.
- Cancel: stop leaves the user bubble with no reply and no stopped marker. Focus returns to the input (`afterCancel.focus`).
- Text growth per frame: not measured. The sampler's paragraph selector matched no reply nodes (`len=0` throughout), so this is a gap, not an estimate.
- Failure state: not collected. It cannot be forced without misusing the workspace.
- Model or provider label: none shown.

### What this changes for Max Reader

- Hover-in snaps and hover-out fades at 150ms. Max animates hover-in at 100ms, which is the reverse.
- Keyboard movement should move real focus, and Escape from a detail returns focus to the trigger.
- Charts: one accent series, neutral context series, no gridlines or y-axis at small sizes, endpoint labels only, values in a tabular-nums legend, crosshair plus an axis chip on hover. Unlike Linear, Max adds an accessible name and an equivalent data table.
- Agent: a user bubble against unboxed replies is the role hierarchy to follow. Max keeps cited-quote blocks, because its citations point to verbatim source ranges, and it shows the provider and the cancelled state, both of which Linear omits.
