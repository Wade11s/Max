# Path count and layout audit, before and after

Scripts: `tools/ui-audit/pathcount.py --label after`, `tools/ui-audit/layout.py --label after`. Raw: `pathcount/pathcount-after.{md,json}`, `layout/layout-after.{md,json}`. The layout run is on a corpus-acceptance drive that passed 122/0. An earlier layout run sat on a drive that stopped after 91 checks (a model Summary quoted text outside the source, rejected as `invalid_output`), so it was discarded.

## Path count (measured)

Total clicks 313 to 312, keys 3059 to 3059. Every merged change is A class, so no user path got shorter or longer. The path changes are B class and wait on your decision (`rough-edges.md` D1 to D4, L5, Agent placement). The pointer-distance changes (corpus 70187 to 65949, agent 51012 to 55977) come from screen position: new Insights and streaming rows move targets. They are not a usability result.

## Layout (measured)

| view | align lines 1440 dark, base to after | baseline misses |
|---|---|---|
| today | 35 to 32 | 3 to 3 |
| inbox | 41 to 42 | 22 to 23 |
| library | 66 to 67 | 2 to 2 |
| others | unchanged | unchanged |

Off-token spacing is 0 before and after, and no view overflows at 1440 or 1024. The alignment grid did not move. Inbox keeps 22 baseline misses, the largest gap, and it is not fixed in this round.

## Why inbox keeps 22 baseline misses

All 22 sit on `div.reading-row` (plus one on `header.topbar`). The row's Read button is `align-self: center` (`styles.css` `.row-open`) beside a two- or three-line body. The audit anchors on the child with the fewest text lines, which is the button, and a vertically centered control's baseline never lines up with a line of the text block. Spreads are 1.1 px (17 rows), 1.5 to 2.1 px (4), and 9.4 px (one row with a status chip).

This is a choice, not drift. Linear centers trailing row actions the same way (`linear-reference.md`). The fix would be to pin Read to the title baseline, which puts it high on a three-line row. The audit is left unchanged so the number stays comparable; excluding the pattern would only redefine the gauge.
