# B-class prototypes: L5, hover-only row actions, D3, D4 (awaiting decision)

Goal: give you evidence and a recommendation for each B-class change, without merging any of them.

Prototype: `b-class/index.html` (switcher `?item=L5|ROW|D3|D4&v=a|b|c&w=1440|1024&theme=dark|light`). Data: the 20 real items in the screenshot seed (`/tmp/max-reader-baseline/seed/reader.db`), exported by `b-class/export.py`. 6 are on the shortlist, 1 is being read, and all 20 were captured on Dec 8. Measurements come from `b-class/shoot.mjs` and are saved in `b-class/measure.json`. Screenshots are `b-class/<item>-<v>-<w>-dark.png`, plus `-open` and `-hover` shots.

Caveat (measured): the viewport override did not apply, so the page height was 1012px instead of 900. Widths are exact because the body width is fixed. Row counts that depend on height are inflated by up to one row. The Agent placement prototype is in `agent-placement.md` and is not repeated here.

## L5: progress controls in the 344px detail panel

| Variant | Visible buttons | Button rows | Control block height |
|---|---|---|---|
| a. inline 25/50/75 steps (current) | 7 | 3 | 88px |
| b. "Progress n% ▾" menu holding 25/50/75 and Finish skimmed | 4 | 2 | 85px |
| c. segmented meter | 7 | 3 | 115px |

The menu stays inside the panel at both widths (measured). b removes 3 buttons and one row, but it saves only 3px of height. Setting a progress step goes from 1 click to 2. Finish skimmed also moves into the menu.

Recommendation: b, for fewer buttons and the same menu pattern Linear uses. The gain is small. If you set progress often, keep a.

## ROW: Today row actions

| Variant | Action buttons visible on 7 rows | After hovering row 2 | Clicks for Shortlist/Remove on an unselected row |
|---|---|---|---|
| a. always visible (current) | 21 | 21 | 1 |
| b. Read always visible; Shortlist and Remove appear on hover, focus-within, or selection | 9 | 11 | 1 (hover first) |
| c. only on the selected row | 9 | 9 | 2 (select, then act) |

In b, a keyboard user reaches the hidden buttons by Tab, and `:focus-within` reveals them. Read never hides, so the primary action is always discoverable.

Recommendation: b. It removes 12 of 21 buttons with no extra clicks. c saves the same number of buttons but costs a click.

## D3: detail panel below 1120px

| Variant at 1024 | Detail visible | Main width | Main column covered | Longest title |
|---|---|---|---|---|
| a. hidden (current) | no | 808px | 0% | 2 lines |
| b. overlay drawer | yes, 344px | 808px | 43%, including every row's Read button (see screenshot) | 2 lines |
| c. sidebar shrinks to 56px icons and the detail panel stays | yes, 344px | 624px | 0% | 4 lines |

Recommendation: c. It is the only variant where detail and the list are both usable at 1024. The cost is 184px of list width and longer title wraps. b hides the actions you would use the drawer to inform. The same 1024 question applies to the Agent split in `agent-placement.md`, so decide them together.

## D4: empty Timeline weeks

| Variant | Week blocks on real data | Page height |
|---|---|---|
| a. all 12 weeks (current) | 12 | 2113px |
| b. collapse each run of empty weeks to one line ("11 weeks with no captures · Sep 21 – Nov 30") | 2 | 1316px |
| c. hide empty weeks, with a note at the end and a "Show all 12 weeks" button | 1 | 1316px |

The first item lands at the same place in all three because the newest week has items. The gain is below the fold: b and c cut the page height by 38%.

Recommendation: b. It is as short as c and still says when you captured nothing, which is the point of a timeline.

## Open for you

1. L5: a or b. This is about how often you set progress steps.
2. ROW: b or c (I recommend b), or keep a.
3. D3: c, b or a. Decide this together with the Agent placement at 1024.
4. D4: b or c, or keep a.
