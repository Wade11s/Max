# Candidate 2 rationale

Goal: a deep, Linear-inspired visual and interaction polish of Max Reader, with no new features and no changed interaction semantics. Branch `arena/ui-2`, base `940729a`.

## Approach

One source of design truth. `tools/design/tokens.mjs` generates `frontend/src/tokens.css`: dark and light colour scales in OKLCH plus type, space, radius, line, shadow, motion and layout tokens. The generator fails on any out-of-gamut colour and on 24 WCAG contrast floors. `tools/design/lint-literals.mjs` fails on any colour, length, duration or easing literal outside `tokens.css`. Both run inside `bun run test` (`frontend/src/design.test.ts`), so the rule cannot drift. `styles.css` was rewritten on tokens only. The markup changes are small and named in the table below. Window chrome is set in `cmd/reader/main.go`.

## Approaches considered

| Approach | Verdict |
| --- | --- |
| CSS relative colour syntax off one accent (`oklch(from var(--primary) ...)`) | Rejected. It cannot check gamut or contrast at build time, and the light theme needs different lightness steps, not a formula. |
| Generator script emitting OKLCH, with hex shown in comments | Chosen. It checks gamut and contrast, and `--hex` prints the window `BackgroundColor`. |
| Restyle in place, keeping the old token names (`surface-1/2/3`) | Rejected. Those names encode opaque gray steps. Linear's hierarchy is translucent fills over a few surfaces, so the names changed to roles (`fill-hover`, `fill-selected`, `surface-panel`). |
| Rows as separate bordered cards (baseline) | Rejected for lists. Inbox and Today are one bordered surface with hairline dividers, which is Linear's list shape and is denser. Library stays cards, as `DESIGN.md` requires. |
| Fade-in on dialogs, toast, backdrop | Tried, then removed. The shared host occludes windows, WebKit pauses the animation clock, and the dialog stayed at `opacity: 0` in the screenshots (measured: on a visible window the same dialog reaches opacity 1 within 0.5 s). Entry motion now moves but never starts invisible. |
| Transitions on every state | Tried, then narrowed. A paused clock left the nav highlight on the previous item. Only hover-in animates now. Selection, active and focus snap. |

## Density

Compact. Controls are 30px (`--control-md`), small controls 26px, UI type 13px, list rows 12/16px padding. There is no density setting.

## Rough-edge disposition

Evidence paths are in `.arena/shots/` (git-ignored) unless noted.

| # | Disposition | Evidence |
| --- | --- | --- |
| L1 | Fixed. The sidebar and detail panel are `position: sticky` at full viewport height and scroll on their own. | `styles.css` `.sidebar`, `.detail-panel`; `dark-1440/reader-mixed.screen.png` |
| L2 | Fixed. Every route change calls `scrollTo(0,0)` unless a citation focus is pending. | Probe: baseline `scrollY` 1480, title top -1282px; candidate `scrollY` 0, title top 191px |
| L3 | Fixed. The duplicate `Queue / Today` heading is gone; its one unique sentence stays as a note above the list. | `TodayView.tsx`; `*/today.png` |
| L4 | Fixed. Measure is `34em` at 16px (544px), about 70 Latin characters, inside the 65 to 80 range. | `--measure`; `light-1440/reader-quote.png` |
| L5 | Partial. Controls are grouped (state actions, a progress segment, finish actions) and wrap only between groups. In the 344px panel they still take three rows; one row does not fit at that width. | `ReadingControls.tsx`; `*/detail-panel.png` |
| L6 | Fixed. The merge form and merge history have top margins. | `.merge-form`, `.merge-history`; `*/tag-manager.png` |
| L7 | Not done. This is D4 and waits for you. | n/a |
| H1 | Fixed. Reading controls have no borders; one hairline sits above the detail list. | `*/detail-panel.png` |
| H2 | Fixed. `--hairline-width` is 0.5px at 2dppx, one device pixel. | `tokens.css` `@media (min-resolution: 2dppx)` |
| H3 | Fixed. Hairlines are translucent (`white 8%` dark, `black 9%` light), and cards add a 1px ring shadow, as Linear does. | `--hairline`, `--shadow-ring` |
| T1 | Fixed. The stack is `system-ui, -apple-system, "PingFang SC", "Hiragino Sans GB", "Segoe UI", sans-serif`, with no SF optical cut. | `--font-ui` |
| T2 | Fixed. `font-variant-numeric: tabular-nums` is set on `body` and inherited everywhere. | `styles.css` `body` |
| T3 | Fixed. Eight sizes: 11, 12, 13, 15, 16, 18, 20, 24px, from Linear's scale plus a 16px reading size. No 10px or 28px. | `--text-*` |
| T4 | Fixed. Note and selection textareas use UI type. | `.note-markdown`; `*/notes.png` |
| S1 | Fixed. Hover-in runs 100ms with `ease-out-quad`, from one shared rule. | `styles.css` shared states |
| S2 | Fixed. Every button kind, nav item, segment, row-open and citation has `:active`. | `styles.css` |
| S3 | Fixed. A global `:focus-visible` ring uses `--focus`; rows draw it inset so the list's overflow does not clip it. | `styles.css` |
| S4 | Fixed. `aria-busy` is set on main while loading, and on Capture, Retry extraction, Agent enable and every Load more button. One shared rule draws a spinner on a busy button, a pending chip and a queued or running Agent task. | `grep aria-busy`: 9 sites |
| S5 | Fixed. A disabled primary is a neutral fill with subtle ink, not a faint accent. | `.primary:disabled`; `*/tag-manager.png` (`Create tag`) |
| C1 | Fixed. The accent is kept for the view's one primary action (Capture, dialog submit, note save, Ask), focus, selection and Agent provenance. Today `Read`, recommendation `Read`, `Finish read` and `Open in Reader` are secondary. | `*/today.png`, `*/detail-panel.png` |
| C2 | Fixed. 0 colour literals outside `tokens.css`; the lint proves it. | `node tools/design/lint-literals.mjs` |
| C3 | Fixed. 0 length or time literals outside `tokens.css`. Breakpoints in media preludes stay literal because custom properties cannot be used there. | same |
| C4 | Fixed. One `--backdrop` token for both dialogs, also defined on `::backdrop`, which does not inherit from `:root`. | `tokens.css` |
| M1 | Partial. Dialogs and the toast enter with a 160ms `ease-sheet` move. List selection and panel changes snap on purpose (see the paused-clock finding above). | `styles.css` |
| M2 | Fixed. Durations, shift and scale are tokens that drop to 0 under `prefers-reduced-motion: reduce`; the spinner loops stop. | `tokens.css`, `styles.css` |
| W1 | Fixed. `TitleBarHiddenInset`, traffic lights at (18, 18), `Transparent`, `VibrancySidebar`, and `BackgroundColor` set from the canvas tokens. The sidebar and page header are `--app-region: drag`, and every control is `no-drag`. | `cmd/reader/main.go`; `dark-1440/reader-mixed.screen.png` shows inset lights and sidebar material |

Missing metadata: empty spans in meta rows and an empty `.row-sub` are `display: none`, so they leave no gap. Long titles: `text-wrap: pretty`, `overflow-wrap: anywhere`, no clipping in any of the 48 shots. Mixed Chinese and English: PingFang SC in the stack, `line-break: strict` in the Reader.

## Deviations from the Linear reference

- Weights 510 and 590 are used as measured. The system font is variable, and the shots show distinct medium and semibold weights.
- Light canvas is pure white with a 0.982 panel, Linear's light ramp. The `DESIGN.md` light canvas `#f7f8f8` was not used.
- Buttons are 6px rounded rectangles, not Linear's marketing pill buttons. `DESIGN.md` defines 6px for buttons, and pills read as marketing, not product.
- The accent `#5e6ad2` (OKLCH 0.567 0.159 275) is kept as the brand colour. Accent text uses a lighter `primary-ink` for contrast (7.9:1 dark, 6.3:1 light). Chroma drops to 0.12 in dark, because 0.159 at L 0.72 is outside sRGB (the generator caught it).
- White on the accent is 4.71:1, just over AA. Linear's own `#5e6ad2` has the same ratio.
- PingFang SC is in the font stack, which Linear does not do.
- Selection and panel changes do not animate (see above).

## Verification notes

- `shoot.py` at this head produces 48 shots (12 views). The 52-shot baseline came from an earlier version that also shot `reader-scroll-carryover`. L2 was measured separately because `shoot.py` resets scroll itself before the long-title shot.
- On this host the app window sometimes drops out of the accessibility tree under load, which fails the System Events resize (error -1719). Three interleaved rounds showed it on the baseline build too: base 2 of 10 resize failures in round 1, and every build 0 of 10 in rounds 2 and 3. A single early sample had blamed my change; the repeat did not support that.
- `RequestSingleInstanceLock` makes a second `reader-e2e` exit at once with code 0, so candidates cannot run their apps at the same time. The final shoot ran when no other candidate's app was up.

## Open questions for you

1. D1 to D4 stand as listed in `rough-edges.md`.
2. L5: a 344px detail panel cannot fit seven reading controls on one row. Options are to keep the three grouped rows, or move the progress steps into a menu (an interaction change).
3. Should list selection get motion? It snaps now because an occluded window freezes animations, and a stuck highlight is worse than none.
