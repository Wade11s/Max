# Agent dialog placement (B class, awaiting decision)

Goal: pick where Agent Chat lives so that ask, read the answer, and open a citation all work at 1440 and 1024 without losing the answer or the cited text.

Prototype: `.scratch/ui-agent/index.html` (switcher `?place=A|B|C|D&w=1440|1024&theme=dark|light`). Data: real `agent-summary-chat` run, exported by `.scratch/ui-agent/export.py` (20 blocks, 5 messages, 3 citations checked verbatim against block offsets, Chinese answers with English quotes). Measurements: `.scratch/ui-agent/shoot.mjs` → `.scratch/ui-agent/measure.json`. Screenshots: `docs/pstack/ui-polish/agent/`.

## Measured (dark, real data)

| Place | Width | Chat px | Article px | Longest answer lines | After citation: mark visible | Article hidden by chat | Chat still open |
|---|---|---|---|---|---|---|---|
| A 344 detail panel | 1440 | 343 | 510 | 6 | yes | 0% | yes |
| A 344 detail panel | 1024 | none | 510 | n/a | n/a | n/a | panel hidden below 1120px |
| B resizable side panel | 1440 | 419 | 510 | 5 | yes | 0% | yes |
| B resizable side panel | 1024 | 420 (overlay) | 510 | 5 | yes | 53%, 82px of the mark | yes |
| C centred dialog | 1440 | 640 | 510 | 3 | yes | 0% | no, closes to show the mark |
| C centred dialog | 1024 | 640 | 510 | 3 | yes | 0% | no |
| D split beside Reader | 1440 | 419 | 510 | 5 | yes | 0% | yes |
| D split beside Reader | 1024 | 359 | 368 | 6 | yes | 0% | yes |

First version of the script reported `covered=false` for B at 1024 because it probed only the mark's first pixel, which sat left of the overlay. The screenshot showed otherwise. The script now measures the overlap of the whole article column. That is the number in the table.

## Path: ask → read answer → open citation → keep reading the answer

Counted on the prototype model, from Reader with the item open.

| Place | 1440 | 1024 |
|---|---|---|
| A | 1 click input, type, Enter, scroll panel past detail content, 1 click citation = 3 actions + 1 scroll | not reachable without the detail panel |
| B | 1 open, type, Enter, 1 click citation = 3 + typing | same, then 1 close to read the hidden half of the article, 1 reopen to continue = 5 |
| C | 1 open, type, Enter, 1 click citation (dialog closes), 1 reopen to read the rest = 4 | 4 |
| D | 1 open, type, Enter, 1 click citation = 3 | 3 |

## Options and trade-offs

1. A, keep it in the 344px detail panel. No new layout. Answers wrap longest, the chat sits below status, tags and relations, and it disappears below 1120px. 1024 has no Agent at all.
2. B, resizable side panel. Width is the user's choice at 1440. At 1024 it must overlay and hides half the article, including part of the cited sentence.
3. C, centred dialog. Widest answers, fewest lines. A citation has to close it, so the answer and its source are never on screen together. Fits a one-off question, not a conversation about a text.
4. D, split beside Reader. Answer and cited sentence stay on screen together at both widths. Cost at 1024 is the article measure, 510px down to 368px (about 24em of a 34em measure).

## Recommendation

D, a split pane beside Reader, opened from Reader and from the detail panel, closed with Escape, focus back to the trigger. It is the only placement where the path stays at 3 actions at both widths and the cited text is never covered (measured). A keeps a short entry point in the detail panel ("Ask about this item") that opens D, so the list views keep their current shape.

Open question for you: whether 368px article width at 1024 is acceptable while chatting, or whether D should cap the chat at 320px there. That is a density call, not something the prototype can settle.
