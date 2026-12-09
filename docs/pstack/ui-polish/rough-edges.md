# Rough edges in the current UI

Baseline: build `build/reader-e2e` at git `940729a`, captured 2026-12-08. Screenshots are `.scratch/ui-redesign-evidence/baseline/<theme>-<width>/<view>.png` (52 files; `manifest.json` records method, item ids, and per-shot facts). Data is the 20 corpus items captured through the Capture dialog, 6 shortlisted, one note, and one real zh-Hans Agent Summary of `blog-reflection-evergreen-notes`.

Each entry names a screenshot, a source location, and how it was established: **measured** (a script or count), **seen** (read off a screenshot), or **inferred**.

Entries marked **Decision** are not visual defects. Fixing them changes data, behaviour, or interaction semantics, which the brief puts outside this redesign. They are listed so you can rule on them.

## Layout

| # | Defect | Screenshot | Source | Basis |
| --- | --- | --- | --- | --- |
| L1 | The sidebar scrolls away with the page. On a long Reader item the left column is empty. | `light-1440/reader-quote.png` | `frontend/src/styles.css:96-103` (`.sidebar` has no `position: sticky`); `.app-shell` grows with content (`:89-94`) | seen; rule read |
| L2 | The Reader keeps the previous item's scroll position. Opening the long-title item after the quote item lands at `scrollY` 1047 with the title at y -849. | `dark-1440/reader-scroll-carryover.png` (and the other three widths/themes) | no `scrollTo` in `frontend/src/App.tsx` or `frontend/src/views/ReaderView.tsx` | measured (`.scratch/baseline/probe/probe-layout.json`) |
| L3 | Today shows its title and subtitle twice: the page header, then a `Queue` eyebrow with `Today` again and the same sentence extended. | `dark-1440/today.png` | `frontend/src/App.tsx:66-69` (`HEADINGS.today`); `frontend/src/views/TodayView.tsx:98-109` | seen |
| L4 | Reading measure runs long. One body line counts 94 characters. | `light-1440/reader-quote.png` | `frontend/src/styles.css:786-790` (`max-width: 72ch` at 16px; `ch` is the width of `0`, wider than average Latin text) | measured from one line |
| L5 | In the detail panel the progress buttons (25%, 50%, 75%, Finish read, Finish skimmed) wrap to a second row. | `light-1440/tag-manager.png`, right column | `frontend/src/components/ReadingControls.tsx:66` | seen |
| L6 | Merge history sits directly under the Merge row with no gap. | `light-1440/tag-manager.png` | `frontend/src/components/TagManager.tsx:202`; `.merge-history` has no top margin in `styles.css` | seen |
| L7 | Empty weeks take a full card each (`0 saved · 0 remaining`, `No captures this week`), six of them above the fold. | `light-1024/timeline.png` | `frontend/src/views/TimelineView.tsx` (line not traced) | seen |

## Hairlines and surfaces

| # | Defect | Screenshot | Source | Basis |
| --- | --- | --- | --- | --- |
| H1 | Two hairlines stacked in the detail panel. | `light-1440/tag-manager.png`, right column under the progress buttons | `.reading-controls` `border-bottom` `styles.css:1021` meets `.detail-list` `border-top` `styles.css:641` | seen; rules read |
| H2 | Every hairline is a CSS `1px`, so 2 device pixels on Retina. SPEC and Linear both aim for a 1 device pixel or translucent line. | all | 62 `1px` border declarations, 0 at `0.5px` | measured (grep) |
| H3 | Borders are opaque grays (`--hairline: #23252a` dark). Linear's card edge is `rgba(255,255,255,.08)` plus a 1px dark ring. | `dark-1440/library.png` | `styles.css:2-38` | measured against `linear-reference.md` |

## Typography

| # | Defect | Screenshot | Source | Basis |
| --- | --- | --- | --- | --- |
| T1 | No `PingFang SC` in the font stack. Chinese relies on the system fallback. | `dark-1440/agent-panel.png` | `styles.css:15` (`--ui`) | read; render effect measured in step 0.2 |
| T2 | No tabular figures anywhere: Weekly review counts, reading times, progress percent, version numbers. | `dark-1440/today.png` | 0 hits for `tabular-nums`, `font-variant-numeric`, `font-feature-settings` | measured (grep) |
| T3 | Ten font sizes with no scale: 10, 11, 12, 13, 15, 16, 18, 20, 24, 28px. 10px appears 11 times. | all | `styles.css` | measured |
| T4 | The New note textarea and its placeholder are monospace while the rest of the form is UI type. | `dark-1440/notes.png` | `styles.css:1520-1524` | seen; may be deliberate for Markdown |

## Interaction states

| # | Defect | Screenshot | Source | Basis |
| --- | --- | --- | --- | --- |
| S1 | Hover changes are instant. 18 `:hover` rules, no `transition` anywhere except the spinner. Linear uses 100ms `ease-out-quad`. | n/a (state) | `styles.css` (`:hover` at 156, 233, 244, 254, 328, ...) | measured (grep) |
| S2 | No `:active` state on any control. | n/a | 0 hits | measured |
| S3 | `:focus-visible` is styled on 4 selectors only. | n/a | `styles.css` | measured |
| S4 | No shared loading state (`aria-busy` 0 hits). Agent buttons have no visible pending treatment in the rule set. | n/a | `styles.css`; `frontend/src/components/AgentPanel.tsx` | measured (grep); runtime unverified |
| S5 | Disabled primary buttons render as a washed-out accent (`Create tag`, `Ask`) and read as active-but-faint. | `light-1440/tag-manager.png` | `.primary:disabled` rules in `styles.css` | seen |

## Color and tokens

| # | Defect | Screenshot | Source | Basis |
| --- | --- | --- | --- | --- |
| C1 | Accent is everywhere: a solid accent `Read` on every Today row, solid `Capture`, `Finish read`, full-width `Open in Reader`. Linear keeps the accent for focus and brand. | `dark-1440/today.png`, `light-1440/reader-quote.png` | `frontend/src/views/TodayView.tsx:214,271` (`primary small`) | seen |
| C2 | Five color literals outside tokens. | n/a | `styles.css:230, 266, 826, 1658, 1689` | measured |
| C3 | 477 `px` literals outside custom properties, 49 distinct values. No spacing, radius, or motion tokens. Radius values: 6, 8, 4, 3, 999px, 50%. | n/a | `styles.css` | measured |
| C4 | Two different dialog backdrops: `rgba(0,0,0,.45)` and `color-mix(#000 55%)`. | `dark-1440/capture-dialog.png` | `styles.css:826` vs `:1689` | measured |

## Motion

| # | Defect | Screenshot | Source | Basis |
| --- | --- | --- | --- | --- |
| M1 | No motion on dialog open and close, panel changes, or list selection. | n/a | `styles.css` | measured (grep) |
| M2 | `prefers-reduced-motion` covers only the spinner. Fine today, but nothing is tokenized to extend. | n/a | `styles.css:987-989` | measured |

## Window chrome

| # | Defect | Screenshot | Source | Basis |
| --- | --- | --- | --- | --- |
| W1 | Default title bar, no inset traffic lights, no sidebar vibrancy. MyGo v0.11.1 offers all three and the MyGo spike uses them (`.scratch/ui-shell-spike/mygo/main.go:60-64`). | not visible: the automation capture grabs the web view only | `cmd/reader/main.go:61-68` sets title and size only | read |

## Long titles and missing metadata

No long title was clipped in the 52 shots. The 113-character title wraps fully in the Reader (`*/reader-long-title.png`), Today rows, and the detail panel. `text-overflow: ellipsis` appears once (`styles.css:688`, element not traced). Missing metadata (no tags, no relations) renders as sentences, not empty gaps (`light-1440/tag-manager.png`).

## Decisions for you

| # | Issue | Why it is not a visual fix | Evidence |
| --- | --- | --- | --- |
| D1 | The Reader renders headings, block quotes, and code as same-weight paragraphs. | Structure is lost at three layers, two of them before the UI. (1) The test corpus server strips `#`, `>`, list markers, and code fences, then wraps each line in `<p>` (`tools/verify/corpus_fixtures.py`, `_text_lines` and `html_page`). (2) Go ingest keeps plain text only (`internal/ingest/html.go`, `article.RenderText`), and `ingest.Block` has no kind field (`internal/ingest/quality.go:15`), so a real `<blockquote>` page would also flatten. (3) The UI renders every block as `<p>` (`frontend/src/views/ReaderView.tsx:357`). A fix needs a block-kind field in the data model, an ingest change, and a fixture change. Not an app defect: the visible `notification\_info` escape and the stand-alone `os.system()` line are fixture artifacts. `_text_lines` passes Markdown escapes through and splits on source lines, and a real HTML page carries neither. | `light-1440/reader-quote.png`; manifest `reader-quote` meta `blockquotes: 0, gtBlocks: 0`; source has 10 quote lines. The same WKWebView renders 8 block quotes in the MyGo spike, so the shell is not the limit. |
| D2 | The Tag manager opens non-modal, top-left, with no backdrop. Capture is modal and centred. | `TagManager.tsx:43-57` renders `open` instead of `showModal()` on purpose (comment at `:49`). Making it modal changes focus and page interactivity. | `light-1440/tag-manager.png` vs `light-1440/capture-dialog.png` |
| D3 | The detail and Agent panels disappear between 960 and 1120px. The window minimum is 960. | Showing them at narrow widths needs a new pattern (drawer, overlay, or stacked), which is an interaction change. | `styles.css:940-948`; `cmd/reader/main.go:66`; `dark-1024/agent-panel.png` (panel rect 0x0, measured) |
| D4 | Empty Timeline weeks could collapse. | Changes what the view lists. | `light-1024/timeline.png` |
