# Today queue

Today is the reading queue. It combines items already in progress with items the user shortlisted, keeps the user's manual order, and lets a row be removed without clearing its Shortlist mark. The weekly review sits above the queue and changes the stale threshold.

## Sub-features

- `today-sources` labels each row Continue reading or Shortlist from the item state.
- `today-order` moves a row up or down and keeps that order for later automatic arrivals.
- `today-hide` removes a row from the queue and lists it under Hidden.
- `today-restore` restores a hidden row to its previous slot.
- `today-review` shows saved, finished, skimmed, archived, and stale counts for the week.
- `today-stale` edits the stale threshold in days.
- `today-estimate` shows the total reading minutes for the visible queue.

## How to get to it (user POV)

- Choose `Today` in the left navigation. It is the default view.
- Choose `Read` on a Today row to open the item.
- Use the up and down arrows in `.today-order` to reorder.
- Choose `Remove` to hide a row, then expand `Hidden from Today (n)` and choose `Restore`.
- Edit `Stale after` in the weekly review and choose `Save`.
- Choose `Shortlist` or `Unshortlist` in the row actions to change the source without opening the item.

## Driving it with reader_verify.py

Preconditions:

- A fresh run from the baseline in [the map index](./README.md).
- `doctor` returns `ok: true` and `content_items = 0`.
- No Today overrides exist under `$RUN_DIR/data/reader.db`.

- **Run the mapped journey.** Run `python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature today-queue`. Exit `0`, fourteen checks pass, and two screenshots are written under `$RUN_DIR/evidence/today-queue/`.
- **Build the two sources.** The driver captures fixture `blog.html` and `report.html`, then clicks `.reading-row[data-item-id='<blog>'] .row-open` to put the blog in Continue reading. It opens `#/library`, clicks `.item-card[data-item-id='<report>']`, clicks `.detail-panel [data-action='shortlist']`, and requires the report to be `shortlisted` while still `unread`.
- **Require the source labels.** It opens `#/today`, waits for two `.today-row` elements, and requires `ReadingService.Today` to return `[blog, report]` with sources `["continue", "shortlist"]`. `01-today.png` records the queue.
- **Reorder.** It clicks `.today-row[data-item-id='<report>'] [data-action='move-up']` and requires the report first while its source stays `shortlist`.
- **Hide and restore.** It clicks `.today-row[data-item-id='<blog>'] [data-action='hide-today']` and requires the blog in `Today.hidden`, still in Reading. It expands `.hidden-today summary`, clicks `[data-action='unhide-today']`, and requires `[report, blog]` again. `02-today-restored.png` records it.
- **Edit the stale threshold.** It fills `[aria-label='Stale threshold in days']` with `10`, waits for the `Save` button under `.stale-threshold` to leave its busy state, and requires `ReadingService.Review` to report `staleDays: 10`. It also requires `[data-review-count='saved']` to equal the API saved count.
- **Check the persisted side effects.** Read-only SQLite must show two `today_overrides` rows, zero rows with `hidden_at_ms` set, and the setting `review.stale_days = 10`.

## Gotchas

- An item that is both Reading and Shortlisted appears once with source `continue`. The continue list wins.
- Manual overrides exist only after a move or a hide. A fresh two-item run can show `[blog, report]` before any override row exists.
- Removing a row from Today never clears its Shortlist mark or changes its reading state.
- A new automatic arrival is appended after the manual sequence. It does not take the manual slot.
- The stale input accepts 1 to 365. `Save` is disabled when the value equals the stored one.
- The weekly review counts use the configured week start and the stale threshold. A stale count of zero on a fresh run is expected.
- The reading estimate is computed from the normalized text size. It can change after extraction, so read it after the item is `succeeded`.
