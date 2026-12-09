# Text contrast, WCAG 2 and APCA

Script: `contrast_table.py frontend/src/tokens.css contrast-after.json`. Raw output: `contrast-after.txt`. Floors: WCAG 4.5:1 for text, 3:1 for ink-subtle; APCA Lc 75 body, 60 muted and accent, 30 subtle. Sidebar uses the worst rendered pixel measured so far (#252526 dark, #ebecee light) because vibrancy follows what is behind the window.

## Result

- WCAG 2: every pair passes in both themes (measured).
- APCA, light: every pair passes after two 0.005 L moves (ink-subtle 0.63 to 0.625, danger 0.55 to 0.545). Both were WCAG misses on the light sidebar (2.96 and 4.45). The generator now checks danger on the rendered sidebar too.
- APCA, dark: 20 pairs below floor. Every one passes WCAG with margin (ink-muted 4.74 to 6.2). APCA scores light-on-dark text lower than WCAG does.

## Pending your decision

Clearing dark APCA needs these moves (computed, smallest OKLCH lightness that clears every surface):

| Token | Now | Needed | Cost |
|---|---|---|---|
| ink-muted | L 0.65 #8e8f92 | L 0.78 #b6b7ba | uses 59% of the step to ink-secondary; metadata gets close to secondary text |
| ink-subtle | L 0.53 #6b6c6e | L 0.59 #7c7d80 | uses 50% of the step to ink-muted |
| primary-ink | L 0.72 #8f9eef | L 0.785 #a3b2ff | accent text lighter than Linear's #828fff family |
| danger | L 0.70 #f46f68 | L 0.84 #ff9c93 | error text turns pink |

This is an information hierarchy and accent call, so it is not applied.
1. Keep WCAG as the gate and accept dark APCA Lc 39 to 52 on muted text (current, matches Linear's own dark text steps).
2. Raise all four to the APCA floors and flatten the dark hierarchy.
3. Raise only ink-muted and ink-subtle, keep accent and danger.
