# Library views

Library is the complete catalog of captured items. It filters by type, reading state, tag, and sort order, and it can store the current filter as a named saved view. A selected card opens a detail panel with the same reading controls and tags as the Reader.

## Sub-features

- `library-open` shows every item in a card grid and selects a card into the detail panel.
- `library-type` filters by All types, Blog, X Post, Tech Report, or Paper.
- `library-state` filters by All states, Unread, Reading, or Finished.
- `library-tag` filters by a human tag.
- `library-sort` sorts by Newest first or Oldest first.
- `library-save-view` saves the current filters and sort under a name.
- `library-apply-view` reapplies a saved view.
- `library-pin-view` pins a saved view.
- `library-delete-view` deletes a saved view without deleting its items.
- `library-detail` exposes reading controls, tags, extraction status, and Open in Reader for the selected item.

## How to get to it (user POV)

- Choose `Library` in the left navigation.
- Choose a type segment under the filters, or change the reading state, tag, or sort selects.
- Enter a name in `Save current filters` and choose `Save view` to store the view.
- Choose a saved view name to apply it, its star to pin or unpin it, or its `×` to delete it.
- Choose a card to select it, or `Read` on the card to open the Reader.
- Choose `Manage tags` in the saved-view bar to open the tag manager.

## Driving it with reader_verify.py

Preconditions:

- A fresh run from the baseline in [the map index](./README.md).
- `doctor` returns `ok: true` and `content_items = 0`.
- No saved views exist under `$RUN_DIR/data/reader.db`.

- **Run the mapped journey.** Run `python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature library-views`. Exit `0`, ten checks pass, and two screenshots are written under `$RUN_DIR/evidence/library-views/`.
- **Build two types.** The driver captures fixture `paper.html` as type `paper` and `blog.html` as type `blog`, then opens `#/library` and waits for two `.item-card` elements. `01-library.png` records the grid.
- **Filter by type.** It clicks the segment whose text is `Paper` inside `.segmented[aria-label='Content type']` and requires one card whose text contains the paper title and not the blog title.
- **Save the view.** It fills `[aria-label='Saved view name']` with `Papers to read` and clicks the `Save view` button in `.save-view-form`. `ReadingService.ListSavedViews` must return the view with `type: "paper"`.
- **Pin the view.** It clicks `.saved-view .pin-button` and requires `pinned: true` for that view.
- **Apply the view.** It clicks `All types`, waits for both cards, clicks `.saved-view-name`, and requires the grid to return to one paper card. `02-library-saved-view.png` records it.
- **Delete the view.** It clicks `.saved-view .tag-remove` and requires `ListSavedViews` to no longer include the view.
- **Check the persisted side effects.** Read-only SQLite must show `saved_views = 0` and `content_items = 2` after the deletion.

The scripted journey does not cover the reading-state filter, tag filter, sort select, pagination, or the detail-panel controls. The detail panel's shortlist control is covered by the Today journey.

## Gotchas

- A saved view stores the filters that were active when it was named, plus the sort. It does not store a tag selection unless a tag filter was active.
- Saved view names are unique without regard to case and are capped at 60 characters. Saving an existing name updates that view instead of creating a second one.
- Applying a saved view also applies its sort. Clear a filter before assuming a view is wrong.
- Deleting a saved view has no undo and does not touch items.
- The grid pages at 30 cards. A filter that hides everything shows `No items match these filters`, not the fresh-library empty state.
- The detail panel is selection state, not navigation. Double-clicking a card opens the Reader.
- Pinned tags appear above the filter bar and apply on click. They are not part of the saved view.
