# UI preservation inventory

## Source of truth

Use the current application at baseline `2a3d31085c861cfb46695d2176994626cdccb66d` as the behavior target. `DESIGN.md`, `tools/design/tokens.mjs`, and the current frontend explain that target. Older audit documents do not prove the current head.

The independent UI inventory ran in Rex handle `0f73e9`. The parent spot-checked the 1120px rules, the undefined `--control-lg` reference, and AgentPanel placement before closing the tab.

## Preserved foundations

- Generate color roles from `tools/design/tokens.mjs`. The generated accent is `#5d6ad2`, not the approximate value in `DESIGN.md`.
- Keep compact system typography, hairlines, restrained surfaces, and one accent.
- Keep radii at 4px for tags, 6px for buttons and inputs, 8px for cards and panels, and 12px for dialogs.
- Keep 100ms control transitions, 160ms dialog and toast entrances, and 240ms available slow motion. Reduced motion makes them instant.
- Keep the 48px title region, hidden system title bar, traffic-light inset, and sidebar vibrancy.
- Above 1120px, use a 216px sidebar, fluid main region, and 344px detail panel.
- At 1120px and below, current code hides inline detail and provides a 344px right overlay. This differs from the older `DESIGN.md` wording.
- Preserve separate sidebar, main, and detail scroll ownership. Long titles, URLs, and mixed-language text must wrap.
- Preserve both Agent entry points, the shared detail panel and the standalone Agent page.
- Preserve Insights without a detail panel and charts without motion.

## App-owned NSH controls

Build the theme and these controls before feature pages.

- `Icon`, `Button`, `IconButton`, `Input`, `Textarea`, `Field`, `Select`, `Menu`, `Popover`, `Tooltip`, and `ContextMenu`.
- `Tabs` or a segmented control, `Dialog`, `AlertDialog`, `Sheet`, `Toast`, `Separator`, `Badge`, `Surface`, `ListItem`, `Empty`, and `Spinner`.
- Sidebar and navigation rows, title bar, virtualized content lists, Reader text and selection controls, and accessible chart components.
- A native macOS application menu containing the same commands and shortcuts as their keyboard bindings.

Use one SVG icon family. Current typed glyphs need accessible native replacements without changing their commands.

## Motion inventory input

| Change | Current behavior | Reduced motion |
|---|---|---|
| Hover, pressed, focus, and selection | 100ms color and opacity transition | Instant |
| Capture and Tag dialogs | 160ms fade with 4px rise and 0.98 scale | Instant |
| Toast and selection toolbar | 160ms or 100ms entrance | Instant |
| Busy indicator | 800ms spinner | Static |
| Detail overlay | Current code changes transform without a declared transition | Instant |
| Sidebar, progress menu, and disclosures | Current code changes without declared motion | Instant |
| Charts | No motion | No motion |

Do not add list waves, ambient motion, or sound. Each NSH screen needs its own written inventory before implementation.

## Drift and open evidence gaps

- The detail section order in current code differs from `DESIGN.md`. Preserve current code unless the user chooses a product change.
- Current chart grouping uses local-time weeks while older design text says UTC. Verify the current database result before encoding the NSH rule.
- Current selection rows use an inset accent line while the general NSH guide discourages leading-edge selection bars. Preserve the existing product visual language and record the exception.
- Current buttons use a pointer cursor while NSH guidance uses the default cursor. Test native behavior before deciding whether the platform can preserve the current visual convention without breaking control semantics.
- `--control-lg` is referenced by the progress menu but is not defined. Do not propagate the broken declaration.
- VoiceOver, keyboard-only Reader selection, and offscreen focus containment are not proven by the old evidence.
- Several old audits name earlier commits. Use them as investigation leads only.
