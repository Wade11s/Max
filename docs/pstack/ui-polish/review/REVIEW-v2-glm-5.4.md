# Blind UI review — reading app, macOS

32 images judged: 16 dark set images, 12 light set images, 4 pair images (2 pairs). Every image was opened; nothing outside the packet was read. Grey letterbox bars ignored. Authorship not guessed; designs are referred to by filename and by what their headings say.

## Scoring conventions

| Criterion | 1 | 3 | 5 |
|---|---|---|---|
| Hierarchy | no visible reading order | structure present but duplicated or misweighted | one clear order, nothing repeated |
| Density | empty | sparse, or space not proportionate to content | high, every region earns its space |
| Hairlines | none / too soft to see | missing where needed, or heavier than 1px | consistent 1px separators and card borders |
| Accent restraint | accent on most elements | several filled accent elements per row | accent only on the primary action and selection |
| Interaction states | none | 2–3 kinds visible (selected, badge, empty…) | 5+ kinds visible (selected, hover, focus, disabled, busy, empty) |
| Motion cues in a still | none | control swap (stop button) or dimmed step only | busy text + partial content + elapsed time / spinner |
| Chinese/Latin typesetting | broken glyphs or overlap | † no Chinese visible (neutral), or CJK weight mismatches Latin | consistent weight, fullwidth punctuation, even CJK–Latin spacing |

Capture caveat: `dark-today-D.jpg` and `dark-library-D.jpg` render soft — every glyph and hairline is haloed. Measured Laplacian variance over the content area: dark-today C 2343 vs D 1092; dark-library C 2951 vs D 1310. The other D images measure the same as their C counterparts and were scored normally. Where a design's heading reads "Inbox", "Projects" or "Issues" rather than the screen's own name, it is described by that heading only.

## Sets

### dark-today

| Image | Hierarchy | Density | Hairlines | Accent | States | Motion | CJK | Rank |
|---|---|---|---|---|---|---|---|---|
| dark-today-A.jpg | 4 | 2 | 4 | 5 | 3 | 1 | 3† | 4 |
| dark-today-B.jpg | 3 | 5 | 4 | 3 | 4 | 1 | 3† | 2 |
| dark-today-C.jpg | 4 | 5 | 4 | 5 | 4 | 1 | 3† | 1 |
| dark-today-D.jpg | 4 | 5 | 3 | 5 | 4 | 1 | 3† | 3 |

C wins because accent is confined to the single Capture button while grey "Shortlist" chips and outlined buttons carry each row's state, and the queue reads as one grouped list. B fills every row with an accent-outlined chip plus a filled accent Read button, repeats the page title as a "Today" queue heading under "Today", and floats its helper sentence far right on the "QUEUE" label's line; A shows an inbox notification list with an empty detail pane instead of a reading queue, and D is C's layout rendered soft.

### dark-library

| Image | Hierarchy | Density | Hairlines | Accent | States | Motion | CJK | Rank |
|---|---|---|---|---|---|---|---|---|
| dark-library-A.jpg | 4 | 5 | 4 | 5 | 4 | 1 | 3† | 2 |
| dark-library-B.jpg | 3 | 2 | 3 | 4 | 2 | 1 | 3† | 4 |
| dark-library-C.jpg | 4 | 5 | 4 | 5 | 4 | 1 | 3† | 1 |
| dark-library-D.jpg | 4 | 5 | 3 | 5 | 5 | 1 | 3† | 3 |

C wins on the clearest toolbar — "Save current filters" dark, "Save view" and "Manage tags" visibly disabled — plus a visible hover state (lit "Local-First Software" card with a Read button) at full sharpness. B's "Projects" table reserves Health, Priority and Target date columns that are empty or identical in all five rows ("No updates" ×5, "…" ×3, no target dates), and D, although it is the only image with a selected card and a populated details pane, is rendered soft and crams "Shortlist / Archive / 25% / 50% / 75%" into one unlabelled row.

### dark-reader-mixed

| Image | Hierarchy | Density | Hairlines | Accent | States | Motion | CJK | Rank |
|---|---|---|---|---|---|---|---|---|
| dark-reader-mixed-A.jpg | 1 | 1 | 3 | 5 | 1 | 1 | 3† | 4 |
| dark-reader-mixed-B.jpg | 3 | 5 | 4 | 4 | 4 | 1 | 3 | 3 |
| dark-reader-mixed-C.jpg | 3 | 5 | 4 | 4 | 4 | 1 | 4 | 1 |
| dark-reader-mixed-D.jpg | 3 | 5 | 4 | 4 | 4 | 1 | 4 | 2 |

C and D are the same reading column — accent on Capture and "Finish read" only, a ~75-character measure, and a Chinese summary line whose weight matches the Latin text — with D adding window chrome and a lighter sidebar. All three non-blank designs repeat the same seven progress controls (Shortlist, Archive, 25%, 50%, 75%, Finish read, Finish skimmed) in both the article column and the details pane, B's three Chinese lines run visibly heavier than its Latin runs, and A shows an entirely blank main pane with no header, empty state or spinner.

### dark-capture-dialog

| Image | Hierarchy | Density | Hairlines | Accent | States | Motion | CJK | Rank |
|---|---|---|---|---|---|---|---|---|
| dark-capture-dialog-A.jpg | 4 | 4 | 4 | 4 | 4 | 1 | 4 | 2 |
| dark-capture-dialog-B.jpg | 4 | 4 | 4 | 3 | 3 | 1 | 3† | 4 |
| dark-capture-dialog-C.jpg | 4 | 4 | 4 | 4 | 4 | 1 | 4 | 1 |
| dark-capture-dialog-D.jpg | 4 | 4 | 4 | 4 | 5 | 1 | 3 | 3 |

C wins by a hair over the identical A: the same accent focus ring on the URL field plus a visible text caret and the window chrome, with the Chinese summary behind at an even weight. D's dialog has the clearer affordances (bordered close button, outlined Cancel, a visibly disabled "Regenerate") but its Chinese runs heavier than its Latin runs, and B's "New issue" composer shows no focus indicator on any field, so nothing says where typing will land.

### light-today

| Image | Hierarchy | Density | Hairlines | Accent | States | Motion | CJK | Rank |
|---|---|---|---|---|---|---|---|---|
| light-today-A.jpg | 4 | 5 | 4 | 5 | 4 | 1 | 3† | 1= |
| light-today-B.jpg | 3 | 5 | 4 | 3 | 4 | 1 | 3† | 3 |
| light-today-C.jpg | 4 | 5 | 4 | 5 | 4 | 1 | 3† | 1= |

A and C are the same design — accent on Capture only, grey chips, readable two-line titles — and differ only in A including the macOS window frame. B spends accent on five filled Read buttons and five accent-outlined chips, and duplicates the page title as a "Today" heading under a "QUEUE" label whose helper sentence sits far right on the same line.

### light-library

| Image | Hierarchy | Density | Hairlines | Accent | States | Motion | CJK | Rank |
|---|---|---|---|---|---|---|---|---|
| light-library-A.jpg | 4 | 5 | 4 | 5 | 3 | 1 | 3† | 2 |
| light-library-B.jpg | 4 | 5 | 4 | 5 | 4 | 1 | 3† | 1 |
| light-library-C.jpg | 4 | 5 | 4 | 5 | 3 | 1 | 3† | 3 |

B wins because it is A's grid plus a visible hover state — the "OWASP Top 10 for LLM Applications 2025" card lit with a Read button — under real window chrome. In C all three toolbar buttons ("Save current filters", "Save view", "Manage tags") render as greyed outlines, so it is impossible to tell whether the primary one is enabled, and no card shows hover or selection.

### light-capture-dialog

| Image | Hierarchy | Density | Hairlines | Accent | States | Motion | CJK | Rank |
|---|---|---|---|---|---|---|---|---|
| light-capture-dialog-A.jpg | 4 | 4 | 4 | 4 | 4 | 1 | 4 | 1= |
| light-capture-dialog-B.jpg | 4 | 4 | 4 | 4 | 4 | 1 | 4 | 1= |
| light-capture-dialog-C.jpg | 4 | 4 | 4 | 4 | 5 | 1 | 3 | 3 |

B and A tie: the same focused URL field (B also shows the caret), fullwidth Chinese punctuation with even CJK/Latin weight across the four-point summary, and a visible disabled state on "Save view"/"Manage tags" in the toolbar behind. C's dialog has a bordered close button, an outlined Cancel and a disabled "Regenerate", but its Chinese summary is visibly heavier than the Latin runs and the sidebar is out of frame.

### light-reader-mixed

| Image | Hierarchy | Density | Hairlines | Accent | States | Motion | CJK | Rank |
|---|---|---|---|---|---|---|---|---|
| light-reader-mixed-A.jpg | 3 | 5 | 4 | 4 | 5 | 1 | 4 | 1 |
| light-reader-mixed-B.jpg | 3 | 5 | 4 | 4 | 4 | 1 | 4 | 2 |
| light-reader-mixed-C.jpg | 3 | 5 | 4 | 4 | 4 | 1 | 3 | 3 |

A wins because it shows two sidebar states at once — an accent focus outline on "Today" while "Reader" carries the selected pill — on top of B's identical layout. C's three visible Chinese lines run noticeably heavier than the Latin text beside them and its measure stretches to ~95 characters, and all three repeat the seven progress controls in both the article column and the details pane.

## Pairs

| Image | Hierarchy | Density | Hairlines | Accent | States | Motion | CJK | Verdict |
|---|---|---|---|---|---|---|---|---|
| chart-A.jpg | 3 | 3 | 3 | 3 | 3 | 1 | 3† | — |
| chart-B.jpg | 4 | 2 | 4 | 4 | 4 | 1 | 3† | pick |
| agent-streaming-A.jpg | 4 | 5 | 4 | 5 | 5 | 4 | 4 | pick |
| agent-streaming-B.jpg | 4 | 2 | 3 | 5 | 4 | 3 | 4 | — |

**Chart — pick B.** B states its questions ("Am I finishing what I save?", "How old is what I have not read?"), labels every series with a count and gives every bucket a track, so the age-of-unread card is answered outright (24 unread, all under a day). A's "Progress" card leaves its two thin accent bars unexplained against a legend that says "Started 0", has no y-axis or intermediate ticks, and shows two figures that disagree — 83 of 86 scope on the chart versus a "94% of 50" ring beneath it. B's left card still fails its own "12 weeks" framing: eleven weeks are blank with only "Sep 21" and "This week" on the axis, and its legend names "Older than 30 days" while the bars split that into "30 to 90" and "Over 90".

**Agent streaming — pick A.** A shows the stream in progress four ways at once: a "Writing. Citations appear when the answer is done." status line, a third bullet cut off mid-sentence without its full stop, a "Running · first 34.5 s" row beside two "Done" rows with timings, and a disabled "Ask" button. B swaps the send button for a stop square and dims a tool-step line ("核对 Backlog 数量和编号"), but the reply itself is one complete sentence with nothing visibly partial, and the pane below it is empty.

## Three worst concrete problems

1. **`dark-reader-mixed-A.jpg` — blank main pane.** The content area is an empty dark panel: no header, no empty-state text, no spinner. Only the sidebar's selected "Issues" item says where you are.
2. **`dark-reader-mixed-B.jpg` — progress controls duplicated** (same in `dark-reader-mixed-C/D`, `light-reader-mixed-A/B/C`). Shortlist / Archive / 25% / 50% / 75% / Finish read / Finish skimmed appear under the article and again, identically, in the details pane; the three percentage buttons carry no label saying what they set.
3. **`chart-B.jpg` — 12-week chart with 11 empty weeks.** "Saved and finished, 12 weeks" shows a single bar group at the far right, no ticks or gridlines across the other eleven weeks, and only two axis labels, so the heading's question is not answered over the period it claims.
