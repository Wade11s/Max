# Chart decision (C class, decided by the parent)

Prototype: `.scratch/ui-charts/index.html` (throwaway, switcher over chart, placement, data size, theme, width). Shots and measurements: `.scratch/ui-charts/shots/`, `.scratch/ui-charts/measure.json`. Real data comes from a corpus-acceptance run (`real.json`). The `many` case is synthetic, labelled SYNTHETIC DATA on the page, and is never used in review shots.

The real data shapes this decision. After a full first session, everything sits in one week and one day: 25 saved, 1 read, 1 skimmed, and all 25 open items are less than a day old. A chart that only reads well with months of history fails a new user.

## Candidates

| # | Chart | Question | Zero | Few (real) | Many (synthetic) | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| A | Saved vs finished per week, 12 weeks | Am I finishing what I save? | Clear empty state | One week pair, honest: 25 saved against 2 finished | Clear trend | **Chosen** |
| B | Open backlog over time | Is my backlog growing? | Clear empty state | A line from 0 to 25, which reads as fast growth when it is only the first capture | Clear | Rejected: misleading at first use |
| C | Age of unread, 5 buckets | How old is what I have not read? | Clear empty state | One bar, `<1d` 25, older than 30 days 0 | Clear, and the accent on 30+ days points at triage | **Chosen** |
| D | Finished per day, 30 days | How much did I read lately? | Clear empty state | One bar on today | Sparse, mostly empty days | Rejected: the Weekly review strip already gives this week's count, and the daily view is mostly blank |

## Placement

| Placement | Measured | Verdict |
| --- | --- | --- |
| Today, inside the Weekly review strip | The first queue row moves from y 346 (no chart) to y 368, and at 72px the 5 age rows squash to about 7px each | Rejected: crowds the queue and repeats the strip's own counts |
| Library page header, 64px | At 1024 the age rows are unreadable (`shots/library-C-few-dark-1024.png`) | Rejected |
| New Insights view, 2 columns | 368px charts at 1440 and 332px at 1024, no overflow, render 0.5 to 1.7ms | **Chosen** |

The Insights view is a navigation change: one new sidebar item, with no change to the other views. It is listed separately in the final report.

## Visual rules (from the Linear capture)

One accent series per chart (finished in A, older than 30 days in C), with every other series neutral. No y-axis and no gridlines at this size. A single hairline baseline, endpoint labels only, values in a tabular-nums legend. Every chart has an accessible name that states its numbers, and an equivalent data table. Linear has neither.

## Renderer

Same synthetic 365-bar series at 368 x 140, 25 draws each, in ego lite (Chromium, dpr 1.33). Raw output: `.scratch/ui-charts/bench/size.json`, `render.json`. Sizes come from esbuild minify plus gzip of a draw-only entry.

| Renderer | Added gzip | Median / p90 draw | Output | Token colours | Accessible name |
| --- | --- | --- | --- | --- | --- |
| Hand-written SVG | 566 B | 0.3 / 0.5 ms | SVG, 134 nodes | resolve live (`oklch(0.567 0.159 275)`), so they follow a theme switch | own `role=img` + `aria-label` |
| Observable Plot | 95.2 KB | 1.3 / 2.0 ms | SVG, 370 nodes | resolve live | `aria-label="bar"` only |
| uPlot | 23.4 KB | 0.1 / 0.3 ms | canvas | read once from `getComputedStyle`; a theme switch needs a redraw | none |

**Chosen: hand-written SVG.** The two charts are bars only, so a library adds weight without adding capability. SVG keeps text and lines crisp at any scale, lets `lint-literals.mjs` see every colour as a token, and puts the accessible name and an equivalent table in the markup. Keyboard and tooltip behaviour are written into the component, and VoiceOver reads the `aria-label` and the table. Crispness at 2x in WKWebView is checked in the real app, because ego lite ignores the device-scale override.

The 365-day render time is 0.3 ms median, so draw time needs no optimisation.
