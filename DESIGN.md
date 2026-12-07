# Reading app design system

## Design goal

Help the user decide what to read and understand how it connects to prior reading. Keep controls quiet. Give source text, citations, and relations more space than decoration.

The app UI uses English. Agent output can use another language. Long titles, URLs, and mixed-language text must wrap without clipping.

## Reference and product difference

The Linear reference informs surface hierarchy, compact type, hairline borders, and restrained accent use. It does not define navigation or domain concepts.

Today, Inbox, Timeline, Library, and Notes are product-specific views. Do not copy Linear issue, project, cycle, or team patterns.

## Color

Use CSS custom properties. Do not hard-code color values in components.

Dark theme:

| Token | Value | Use |
| --- | --- | --- |
| `canvas` | `#010102` | Main reading and list background |
| `surface-1` | `#0f1011` | Sidebar, detail panel, and cards |
| `surface-2` | `#141516` | Selected and raised rows |
| `surface-3` | `#18191a` | Hover and menus |
| `hairline` | `#23252a` | Default separators |
| `hairline-strong` | `#34343a` | Inputs and strong separators |
| `ink` | `#f7f8f8` | Primary text |
| `ink-muted` | `#8a8f98` | Metadata and secondary text |
| `ink-subtle` | `#62666d` | Disabled and tertiary text |
| `primary` | `#5e6ad2` | Primary action, focus, selection, and Agent provenance |
| `primary-hover` | `#828fff` | Accent hover |

Light theme:

| Token | Value | Use |
| --- | --- | --- |
| `canvas` | `#f7f8f8` | Main reading and list background |
| `surface-1` | `#ffffff` | Sidebar, detail panel, and cards |
| `surface-2` | `#f1f2f4` | Selected and raised rows |
| `surface-3` | `#e9eaee` | Hover and menus |
| `hairline` | `#dedfe3` | Default separators |
| `hairline-strong` | `#c8cad1` | Inputs and strong separators |
| `ink` | `#16171a` | Primary text |
| `ink-muted` | `#646870` | Metadata and secondary text |
| `ink-subtle` | `#92959d` | Disabled and tertiary text |
| `primary` | `#5e6ad2` | Primary action, focus, selection, and Agent provenance |
| `primary-hover` | `#5e69d1` | Accent hover |

Use semantic red only for destructive confirmation or a real failure. Do not use red counts for old unread content. Use green only for a verified ready or success state.

## Typography

Use `-apple-system`, `BlinkMacSystemFont`, and `Segoe UI` for the UI. Use `ui-monospace`, `SFMono-Regular`, and `Menlo` for identifiers and code.

| Style | Size and line height | Weight | Use |
| --- | --- | --- | --- |
| Page title | `24px / 1.2` | 600 | View title |
| Item title | `18px / 1.35` | 550 | Detail title |
| Card title | `15px / 1.35` | 500 | Library card |
| Body | `13px / 1.5` | 400 | App controls and reading metadata |
| Small | `12px / 1.5` | 400 | Secondary descriptions |
| Caption | `10px / 1.4` | 500 | Type labels and view eyebrows |

Use a larger reading measure inside Reader. Keep the reading column between 65 and 80 characters for Latin text.

## Space and shape

Use a 4-pixel base unit. Common gaps are 4, 8, 12, 16, 24, and 32 pixels.

Use 4-pixel corners for tags, 6 pixels for buttons and inputs, and 8 pixels for cards and panels. Do not use decorative gradients or large shadows. Surface changes and borders provide hierarchy.

## Layout

At a desktop width above 1120 pixels, use three regions:

- Sidebar around 216 pixels.
- Fluid main content.
- Detail panel around 344 pixels.

Below 1120 pixels, hide the detail panel and open details in the main region. Do not compress the main region below a usable reading width.

Today uses rows. Timeline uses week groups with day columns. Library uses a two-column card grid when space permits. These presentations share the same ContentItem state.

## Components

### Reading row

Show unread state, title, source, type, reading time, tags, relation count, and progress. Use an inset accent line for selection. Keep metadata secondary.

### Content card

Show content type, reading state, title, a short summary, tags, source, acquisition time, and relation count. Limit summary lines. Do not put every available action on the card.

### Detail panel

Order content as follows:

1. Type and reading state.
2. Title and source metadata.
3. Reader and Archive actions.
4. Agent Summary or extraction state.
5. Original citation.
6. Explained relations.
7. Tags.

When extraction is pending or failed, remove Summary evidence and relations. Show the extraction state and retry information instead.

### Relation

Show relation type, target title, rationale, and source evidence. Selecting a relation opens that target. Similarity without an explanation is not a visible Relation.

### Tag

Use a neutral bordered label. Mark Agent provenance with one small accent symbol and an accessible text label. Do not assign arbitrary colors to tags.

### Toast

Use Toast for reversible completed actions. Keep Undo clickable and keyboard reachable. Do not use Toast for a failure that needs a persistent explanation.

### Dialog

Use Dialog for capture and destructive confirmation. Focus the first useful input. Support Escape and explicit Cancel. Keep validation next to the field.

## Interaction and accessibility

Support keyboard navigation and visible focus. Use semantic buttons, headings, forms, and dialogs. Provide text alternatives for provenance and status symbols.

Archive supports Undo. Agent Tag merge supports Undo and an audit entry. Tag deletion requires confirmation. Agent tasks expose running, success, failure, cancellation, and interrupted states.

Follow the system theme by default. Preserve readable contrast in both themes. Test long titles, missing metadata, empty relations, extraction failure, and mixed English and Chinese content.

## Evidence

The layout decision and browser evidence are in `docs/pstack/personal-reader-v1/prototype-report.md`. The prototype is throwaway code and must not be imported into production.
