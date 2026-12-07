# UI prototype decision

## Decision

Use a different presentation for each reading task. Keep the same detail panel across all three presentations.

- **Today** uses a reading queue. It groups Inbox, Shortlist, Continue Reading, and Recently Read.
- **Timeline** uses week groups with day columns. Each week shows saved and remaining counts without overdue labels.
- **Library** uses two-column content cards. Cards show type, reading state, tags, a short Agent summary, and relation counts.
- **Item details** use a right panel. The panel contains the Agent summary, original citations, explained relations, and tags.

The production UI will use English. Agent output will default to Chinese and preserve the original quotation language.

## Alternatives

| Variant | Strength | Limitation | Decision |
| --- | --- | --- | --- |
| Reading queue | Gives the next reading action a clear order | Hides the age distribution of the backlog | Use for Today |
| Week timeline | Shows remaining work by acquisition time | Wastes space when a week contains few items | Use for Timeline |
| Content cards | Supports scanning across types and topics | Gives every item equal visual priority | Use for Library |

A single layout cannot represent these tasks well. The hybrid design keeps each task focused without duplicating content or state.

## Visual direction

The prototype uses the Linear reference from getdesign.md as design data. It keeps the dark surface ladder, hairline borders, compact type, and scarce blue-purple accent. It does not copy Linear's navigation or project-management concepts.

The light theme uses a separate surface and text scale. The production app will follow the system theme by default. Tags remain neutral because reading state and Agent provenance already carry semantic color.

## Observed behavior

The browser check exercised the real prototype at a 1440 by 1000 CSS-pixel viewport.

- The queue rendered seven rows with no horizontal document overflow.
- The selected ACP item displayed three relations. Selecting a relation opened the ACP v2 Preview item.
- Archive reduced the queue from seven rows to six. Undo restored seven rows.
- A new URL entered the extraction-pending state. The detail panel displayed no citations or relations in that state.
- Dark and light themes rendered. The long URL wrapped inside the detail panel after the final CSS correction.

Evidence files:

- `evidence/prototype-queue-dark.png`
- `evidence/prototype-timeline-dark.png`
- `evidence/prototype-cards-dark.png`
- `evidence/prototype-queue-light-capture.png`

## Corrections made during the prototype

The first pass allowed the main panel to intercept Undo clicks. The Toast now accepts pointer input while visible.

The first pending state included generic evidence copy. The corrected state removes Agent evidence until extraction succeeds.

The first long URL overflowed its detail container. Titles now wrap at arbitrary character boundaries.

The sample data linked ACP to Local-First Software without a defensible reason. The corrected sample keeps relations within the Agent protocol cluster.

## Production boundary

The prototype is throwaway code in `.scratch/reader-ui-prototype/`. Production React components must not import it. The prototype supplies the layout decision and evidence only.
