# Final Doop and native AppKit comparison

## Evidence pairs

The approved Doop references are in `evidence/doop/`. The native captures are in `evidence/native/`.

| Product surface | Doop reference | Native evidence |
| --- | --- | --- |
| Today light and dark | `today-light.png`, `today-dark.png` | `native/today-light-1440x900.png`, `native/today-dark-1440x900.png` |
| Library light and dark | `library-light.png`, `library-dark.png` | `native/library-light-1440x900.png`, `native/library-dark-1440x900.png` |
| Reader light and dark | `reader-light.png`, `reader-dark.png` | `native/reader-light-1440x900.png`, `native/reader-dark-1440x900.png` |
| Selection toolbar | `reader-light.png`, `reader-dark.png` | `native/reader-selection-light-1440x900.png`, `native/reader-selection-dark-1440x900.png` |
| Narrow list and details | `narrow-list.png`, `narrow-details.png` | `native/library-light-960x600.png`, `native/library-details-light-960x600.png` |
| Inbox and Notes | `inbox-light.png`, `notes-light.png` | `native/inbox-light-1440x900.png`, `native/notes-light-1440x900.png` |

The Doop frames are 1280×800 except for their 960×600 narrow frames. The native wide captures are 1440×900. Native screenshots use the AppKit host's 2× image output. These are structural comparisons, not zero-pixel diffs.

## Matched structure

- The shell has a 216pt sidebar, a fluid main region, and a 344pt wide inspector.
- The sidebar keeps Max identity, Capture, Search, Today, Inbox, Timeline, Library, Notes, Pinned, More, Tags, Review, Agent, and the local-storage footer.
- Today has a weekly strip, separate queue sections, Agent recommendations when present, Hidden, Reorder, and keyboard hints.
- Inbox uses compact rows with extraction failure details and keyboard hints.
- Library uses two-column cards at wide sizes and compact rows at 960px. Filters, saved views, selection, relation counts, and Read actions use the existing services.
- The inspector has a selected-item header, status chips, Read and reading actions, and Summary, Chat, Relations, Notes, and Tags tabs.
- Reader has a narrow serif measure, quiet progress, split Finish actions, and a bottom-docked selection card.
- Relations show type, direction, target, rationale, evidence, provenance, and citations.
- Tags show provenance, merge Undo, audit rows, and danger-styled confirmed deletion.
- Light and dark use the same semantic tokens. No view carries copied dark color literals.

## Exact differences

- The app bundles Source Serif 4 only. `src/ui/Text.tsx` applies the theme's family stacks where text is created. The sans stack prefers Inter Variable and falls back to the platform UI sans, and the mono stack uses the platform monospace, so those faces are the platform's. The earlier Geist and Geist Mono assets were unreachable because no stack named them and were removed. Fontsource package versions and OFL licenses are recorded in `nsh/assets/fonts/`.
- NSH text and control sizes snap to its native scale. Small and standard buttons are 28pt and 32pt rather than the Doop 26px and 30px values.
- The Reader uses NSH `max-w-xl`, a 576pt measure. This approximates the Doop 34em measure without the inline `maxWidth` behavior that broke native pointer selection.
- The existing native narrow contract keeps a 344pt Details overlay. The Doop narrow details frame replaces the main content. Changing that contract would break the preserved `details-overlay` width assertion.
- The nine recorded SVG glyph shapes render through the app-owned `Icon` component. They use muted and accent theme tokens. Native labels, counts, selection, and accessibility names remain.
- The Notes overview shows Markdown source, source-item links, and revision numbers. It does not render an Agent side-by-side diff because `NotesOverview` has no revision rows and the task permits no additional notes query.
- Library cards use the available title, URL, type, state, source, date, and relation count. `ItemSummary` has no editorial summary field, so the cards do not invent one.
- The selection toolbar keeps the existing Save selection and Save as Agent citation actions. It does not add separate Tag, Note, Ask Agent, or Relation commands that the NSH feature map does not support.
- Tags open the Library with the Tags inspector tab. Review opens the existing Insights charts. The standalone Agent page retains its item switcher.
- The screenshots use isolated synthetic fixtures. Their titles and counts differ from the Doop sample content by design.

## Finishing checklist

| Group | Result |
| --- | --- |
| Radius | Passed. Existing 4, 6, 8, and 12pt component roles remain. Cards, controls, chips, and overlays use the shared scale. |
| Typography | The explicit Text wrapper applies the complete theme families, including their fallbacks. The approved 11, 12, and 13pt scale remains. Long English and mixed Chinese Reader text remain readable. The native `Timeline` ink band is 9.5pt and matches the live 2x Doop reference. |
| Spacing and alignment | Passed after correcting sidebar label alignment and Reader header alignment. Wide and narrow pane widths are asserted in the real host test. |
| Color and surfaces | Passed for the captured light and dark frames. Presentation code uses semantic tokens. |
| Hover and pressed | Code checked for shared Button washes, pressed opacity, and disabled states. Pointer hover frames were not separately measured. |
| Focus and keyboard | Passed for the existing macOS visual keyboard journeys. Capture focus return, Details, Search, New tag name, and reduced-motion navigation passed. |
| Motion | Reduced-motion real-host navigation passed. The final frame driver runs with reduced motion. Normal-motion frame timing was not rerun in this focused suite. |
| Loading, empty, failure | Headless journeys passed for empty Library, capture failure, refresh failure, retry, loading, and disabled states. The real-app captures include an empty Notes state. |
| Accessibility | Existing role, name, selected, disabled, and expanded assertions passed on macOS. VoiceOver narration, larger text, and right-to-left layouts were not separately exercised. |

## Review judgment

The core task remains clear in every captured frame. Today, Library, and Reader have distinct presentations for the same selected item. The inspector exposes one task at a time without hiding commands from keyboard users. The remaining differences are explicit and do not change stored reading, notes, Agent, relation, or tag semantics.

## Final verification

`tools/verify/final_ui_replica.sh` passes all 13 checks. The full isolated headless driver passes 25 of 25 files. `ui-parity-metrics` passes sidebar width at 216pt, inspector width at 344pt, nav pitch at 29pt, and `Timeline` ink height at 9.5pt. Logs are committed under `evidence/logs/`, and `evidence/results.tsv` points to them. The earlier nsh-migration acceptance screenshots remain unchanged.

The live Doop image at `http://localhost:4300/i/Js6c7cH8yi.png?scale=2` is committed as `doop/today-light-2x.png`. The same band algorithm measures 9pt on the old 1x PNG and 9.5pt on this 2x PNG. The native baseline therefore uses 9.5pt without a tolerance. See `logs/nav-reference-2x.log`.

The fixed nav crop has a 0-pixel diff against the committed 7524c6c capture. A direct native `Text` control with `fontFamily: "Geist"` also has a 0-pixel diff. The committed before-capture already has the same face. The explicit wrapper makes the family ownership clear, but this evidence does not show a system-to-Geist transition. See `logs/nav-label-diff.log`.

## Consistency pass (2026-12-15, after 811f521)

A second review against the Design Guides, `my-theme.json` and the longbridge specs found and fixed the following. This section is the record; the frames above predate it and need fresh captures.

- The class scale and the theme tokens now agree. `nsh.json` `tailwind.fontSize` declares the my-theme steps (`text-2xs` 11, `text-sm` 12, `text-body` 13); `text-xs` became `text-sm` and `text-sm` became `text-body` across 181 call sites, so metadata stays 12px and body copy moves from NSH's 14px default to the documented 13px. `TYPE_SCALE` and every inline `fontSize` literal are gone.
- The unreachable Geist and Geist Mono assets were removed. Only Source Serif 4 is bundled and it does render.
- The app's `overlay` alias was dropped: in longbridge that token is the modal scrim, so floating surfaces now use `popover`. `duration` is declared at 150, the library default, instead of the undocumented 100 and 160 values above.
- The system title bar is hidden and the app draws its own. The sidebar scrolls, one destination is selected, and narrow Details is a real `Sheet` with Escape, backdrop and focus return.
- Row styling moved into `RowButton` layouts and `NavRow`; feature code no longer passes row padding, borders or state overrides. `nsh/Gallery.live-entry.tsx` shows the layer in every variant, size and state.
- Selection is a persistent wash rather than the library's held hover fill, the Reader has one primary action instead of two, the card body is pressable as a whole, and the repeated stale-day, failure and storage strings were de-duplicated.
- `tools/verify/theme_consistency.py` re-checks the seeds, the class scale, raw colors, unknown color roles and unreachable font registrations without a build. `nsh check` and the longbridge `check_usage` pass.

Not verified in this pass: the headless and macOS suites were not rerun (the sandbox had no disk headroom for per-file Rust builds), and no new light, dark or pointer frames were captured. Those remain open evidence gaps, not passes.
