# Blind UI review — personal reading app (macOS)

Conventions used in every table:

- Scores are 1–5, 5 best. `—` in the CJK column means no Chinese text is visible in that image, so mixed Chinese/English typesetting could not be scored rather than scored low.
- Rank 1 = best design of that screen. For the pairs, rank 1 = the pick.
- The red corner badge does **not** match the filename (e.g. `light-today-A.jpg` is badged "B", `dark-today-B.jpg` is badged "A"), so every image below was identified by reading its file alone, not by badge.
- Eight of the 32 quad files show linear.app's marketing homepage instead of the named screen, and four `dark-*` files are light-theme screenshots. They are listed in the tables so the inventory is complete, but they are ranked last / flagged. See "Three worst concrete problems".

## quads/light-today

| Image | Badge | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Rank |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| light-today-B.jpg | none | 4 | 4 | 4 | 5 | 4 | 1 | — | 1 |
| light-today-D.jpg | A | 4 | 4 | 4 | 5 | 4 | 1 | — | 2 |
| light-today-C.jpg | C | 3 | 3 | 2 | 2 | 4 | 1 | — | 3 |
| light-today-A.jpg | B | 4 | 2 | 3 | 3 | 1 | 1 | — | 4 (not this screen) |

B and D are the same design — one hairline-separated list inside a single card, the accent held to the Capture button, five rows plus the local-storage footer all fitting — and differ only in B's extra "Insights" nav item, so the order between them is not decisive. C promotes every row to a bordered card, fills four Read buttons with the accent, prints "Today" twice as a heading (page title and QUEUE sub-heading) and clips the fifth row at the window bottom; A is not this screen but linear.app's homepage.

## quads/light-library

| Image | Badge | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Rank |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| light-library-A.jpg | B | 4 | 4 | 4 | 5 | 5 | 1 | — | 1 |
| light-library-C.jpg | none | 4 | 4 | 4 | 5 | 4 | 1 | — | 2 |
| light-library-B.jpg | C | 3 | 3 | 3 | 4 | 3 | 1 | — | 3 |
| light-library-D.jpg | A | 4 | 2 | 3 | 3 | 1 | 1 | — | 4 (not this screen) |

A and C share the same three-column hairline card grid, but A additionally shows a hovered card (grey fill with a revealed Read button), the one interaction state C leaves invisible. B's uppercase eyebrows and small-caps labels add noise without adding information, its Capture keycap is an empty white square, and its third row is clipped at the bottom; D is the Linear homepage.

## quads/light-reader-mixed

| Image | Badge | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Rank |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| light-reader-mixed-D.jpg | A | 4 | 4 | 4 | 5 | 5 | 2 | 3 | 1 |
| light-reader-mixed-A.jpg | none | 4 | 4 | 4 | 5 | 4 | 2 | 3 | 2 |
| light-reader-mixed-B.jpg | B | 4 | 4 | 4 | 3 | 4 | 2 | 4 | 3 |
| light-reader-mixed-C.jpg | C | 4 | 2 | 3 | 3 | 1 | 1 | — | 4 (not this screen) |

D and A hold the article to a roughly 60-character measure with the accent on Capture alone, and D additionally shows a keyboard focus ring on the "Today" nav item; both repeat the Reading/Shortlist/Archive/Finish controls in both the article header and the Details pane, and both show only one clipped line of Chinese output. B runs the body text to roughly 95 characters a line, fills "Finish read" with the accent in two places and shows an empty white keycap square, even though its two visible Chinese lines are the best typeset (curly quotes, clean CJK/Latin spacing); C is the Linear homepage.

## quads/light-capture-dialog

| Image | Badge | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Rank |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| light-capture-dialog-D.jpg | none | 4 | 4 | 3 | 4 | 5 | 2 | 4 | 1 |
| light-capture-dialog-B.jpg | C | 4 | 4 | 3 | 4 | 5 | 2 | 4 | 2 |
| light-capture-dialog-A.jpg | A | 4 | 4 | 3 | 4 | 5 | 1 | 3 | 3 |
| light-capture-dialog-C.jpg | B | 4 | 2 | 3 | 3 | 1 | 1 | — | 4 (not this screen) |

D and B are the same dialog — eyebrow, title, focused URL field with a visible caret, Type select, local-storage helper, Choose PDF… / Cancel / Capture — and behind it the Chinese summary uses proper curly quotes (“连接点”, “link closure”) with a dimmed but still readable sidebar. A has identical fields but its Chinese text uses straight ASCII quotes and its backdrop wipes the sidebar out entirely; D is listed above B only for its Insights nav item; C is the Linear homepage.

## quads/dark-today

| Image | Badge | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Rank |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| dark-today-B.jpg | A | 4 | 4 | 4 | 5 | 4 | 1 | — | 1 |
| dark-today-D.jpg | none | 4 | 4 | 4 | 5 | 4 | 1 | — | 2 (light theme, = light-today-B.jpg) |
| dark-today-A.jpg | B | 3 | 3 | 2 | 2 | 4 | 1 | — | 3 |
| dark-today-C.jpg | C | 4 | 2 | 3 | 3 | 1 | 1 | — | 4 (not this screen) |

B is the dark hairline design with the accent confined to Capture and all five rows fitting above the footer; D is that identical design rendered in the light theme (a byte-for-byte-looking duplicate of light-today-B.jpg) and is ranked second on that basis. A is the uppercase, card-per-row variant with four accent-filled Read buttons, an accent bar on the selected nav item, a duplicated "Today" heading and the fifth row clipped at the bottom; C is the Linear homepage in dark mode.

## quads/dark-library

| Image | Badge | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Rank |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| dark-library-A.jpg | C | 4 | 5 | 4 | 4 | 5 | 1 | — | 1 |
| dark-library-D.jpg | none | 4 | 4 | 4 | 5 | 4 | 1 | — | 2 (light theme, = light-library-C.jpg) |
| dark-library-B.jpg | A | 3 | 3 | 3 | 4 | 4 | 1 | — | 3 |
| dark-library-C.jpg | B | 4 | 2 | 3 | 3 | 1 | 1 | — | 4 (not this screen) |

A shows the grid in its richest state — one card hovered with Read revealed, another selected with an accent edge and its Details pane populated down to the Agent ask box — which no other dark shot matches, though the Ask button is cut off at the window's bottom edge. D repeats the light-theme hairline grid (duplicate of light-library-C.jpg), B is the uppercase variant with hover but a clipped third row, and C is the Linear homepage.

## quads/dark-reader-mixed

| Image | Badge | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Rank |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| dark-reader-mixed-B.jpg | B | 4 | 4 | 4 | 5 | 4 | 2 | 3 | 1 |
| dark-reader-mixed-C.jpg | none | 4 | 4 | 4 | 5 | 4 | 2 | 3 | 2 (light theme, = light-reader-mixed-A.jpg) |
| dark-reader-mixed-A.jpg | C | 4 | 4 | 4 | 3 | 4 | 2 | 4 | 3 |
| dark-reader-mixed-D.jpg | A | 4 | 2 | 3 | 3 | 1 | 1 | — | 4 (not this screen) |

B keeps the roughly 60-character measure and the accent on Capture only, with the Chinese output begun in curly quotes but just one line visible before the crop. A stretches the body to roughly 95 characters a line and fills Finish read with the accent in both the article header and the Details pane, though it shows more Chinese lines than B; C is the light-theme duplicate (light-reader-mixed-A.jpg) and D is the Linear homepage.

## quads/dark-capture-dialog

| Image | Badge | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Rank |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| dark-capture-dialog-D.jpg | C | 4 | 4 | 3 | 4 | 5 | 2 | 4 | 1 |
| dark-capture-dialog-C.jpg | none | 4 | 4 | 3 | 4 | 5 | 2 | 4 | 2 (light theme, = light-capture-dialog-D.jpg) |
| dark-capture-dialog-B.jpg | B | 4 | 4 | 3 | 4 | 5 | 1 | 3 | 3 |
| dark-capture-dialog-A.jpg | A | 4 | 2 | 3 | 3 | 1 | 1 | — | 4 (not this screen) |

D is the dark hairline dialog with a visible caret in the focused URL field, curly quotes in the Chinese summary behind it and a dimmed but legible sidebar; C is the same dialog in the light theme (duplicate of light-capture-dialog-D.jpg). B's backdrop erases the sidebar entirely, its Chinese text uses straight ASCII quotes, and no caret is visible; A is the Linear homepage.

## pairs/chart

| Image | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Answers its own heading? | Rank |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|---|:-:|
| chart-B.jpg | 4 | 2 | 4 | 5 | 4 | 3 | — | Yes — both questions resolve to a labelled number | 1 |
| chart-A.jpg | 3 | 4 | 4 | 3 | 4 | 1 | — | Partly — three figures that do not reconcile | 2 |

B's two cards are each titled with the question they answer: "Am I finishing what I save?" resolves to Finished 2 vs Saved 24, and "How old is what I have not read?" resolves to Under a day 24 with every older bucket at 0, with the accent spent only on the Finished series and the Capture button and a "Saved to Inbox" toast as the one transient state. B's weakness is emptiness — 11 of the 12 weeks have no bars and half the page is blank — whereas A's "Progress" panel (a Linear project page) contradicts itself: Scope 86 / Started 0 / Completed 83 sits beside a ring reading "94% of 50", and the area chart has no y-axis scale and no legend.

## pairs/agent-streaming

| Image | Hier. | Density | Hairlines | Accent restraint | States visible | Motion cues | CJK | Rank |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| agent-streaming-A.jpg | 3 | 4 | 4 | 5 | 4 | 4 | 4 | 1 |
| agent-streaming-B.jpg | 4 | 2 | 4 | 5 | 4 | 3 | 3 | 2 |

A shows the stream as text in progress — the third bullet's Chinese comment stops mid-sentence under "Writing. Citations appear when the answer is done.", a bold "Running" row with timings sits below the composer, and Save to Note / Copy / Regenerate / Ask are all visibly disabled — and it typesets English quotations followed by "——" and a Chinese comment cleanly; its gap is that no stop control is visible anywhere. B (a Linear Agent thread) communicates the same state with only a stop square in the composer and one grey step line, breaks "中文" across a line in the user bubble and leaves an English "Reply…" placeholder in a Chinese thread, with most of the pane empty.

## Three worst concrete problems

1. **Wrong window captured — eight quad files are linear.app's marketing homepage ("The product development system for teams and agents"), not the named screen:** `quads/light-today-A.jpg`, `quads/light-library-D.jpg`, `quads/light-reader-mixed-C.jpg`, `quads/light-capture-dialog-C.jpg` (light mode) and `quads/dark-today-C.jpg`, `quads/dark-library-C.jpg`, `quads/dark-reader-mixed-D.jpg`, `quads/dark-capture-dialog-A.jpg` (dark mode). Related: four `dark-*` files are light-theme screenshots — `dark-today-D.jpg` = `light-today-B.jpg`, `dark-library-D.jpg` = `light-library-C.jpg`, `dark-reader-mixed-C.jpg` = `light-reader-mixed-A.jpg`, `dark-capture-dialog-C.jpg` = `light-capture-dialog-D.jpg` — and the corner badges do not match filenames.
2. **Capture button's shortcut keycap renders as an empty white rounded square (the ⌘N glyph is missing):** `quads/light-today-C.jpg`, `quads/light-library-B.jpg`, `quads/light-reader-mixed-B.jpg`, `quads/light-capture-dialog-A.jpg`. The dark counterparts (`dark-today-A.jpg`, `dark-library-B.jpg`, `dark-reader-mixed-A.jpg`, `dark-capture-dialog-B.jpg`) render ⌘N correctly, so the light theme's keycap styling is the fault.
3. **`pairs/chart-A.jpg` — the "Progress" panel gives three answers that do not reconcile:** Scope 86, Started 0, Completed 83 (96%) next to a ring reading "94% of 50", over an area chart with no y-axis labels and no legend for the area vs. the two small bars at Aug 29.
