# Today queue

Today is the reading queue. It combines items already in progress with items the user shortlisted, keeps the user's manual order, and lets a row be removed without clearing its Shortlist mark. Agent recommendations render as a separate suggested source.

## Sub-features

- `today-sources` labels each row Continue reading or Shortlist from the item state.
- `today-order` moves a row up or down and keeps that order for later automatic arrivals.
- `today-hide` removes a row from the queue. `today-restore` puts it back in its slot.
- `today-recommendation` shows a suggested Agent recommendation and opens it.
- `today-stale` applies the stale threshold setting and falls back safely on a bad stored value.
- `today-estimate` is not driven. The queue shows entries. No current driver asserts a minutes total.

## How to get to it (user POV)

- Choose `Today` in the left navigation (`nav-today-button`). It is the default view.
- Choose a Today row to open the item in the Reader.
- Use the row move, hide, and restore controls on the Today list.
- Change the stale threshold in settings. There is no Other-surface shortcut for it.

## Driving it

Preconditions:

- The suite runs through `tools/verify/run_nsh_tests.sh` with isolated stores.

- **Headless queue.** Run `tools/verify/run_nsh_tests.sh --only App.test`. The journeys `Today moves, hides and unhides entries` and `Today shows a suggested Agent recommendation and opens it` in `nsh/App.test.tsx` drive the row controls and require the queue order and the recommendation row after each action.
- **Real host queue.** Run `tools/verify/run_nsh_tests.sh --target macos --only App.macos`. The journey `slice2 Today moves, hides and unhides the first entry` in `nsh/.macos/App.macos.test.tsx` runs the same moves on the native host.
- **Ordering rules, core.** Run `tools/verify/run_nsh_tests.sh --only reading-notes`. `today orders overrides first, skips hidden slots on move, and restores position` and `today surfaces suggested agent recommendations and skips dismissed ones` in `nsh/src/core/reading-notes.test.tsx` pin the manual order, hidden slot, and recommendation rules.
- **Stale threshold, core.** Run `tools/verify/run_nsh_tests.sh --only saved-views`. `Today applies a valid stored stale threshold and falls back safely` in `nsh/src/core/saved-views.test.tsx` covers the setting.

No packaged driver drives Today moves. `packaged_visual.py` screenshots the empty packaged Today view only. Do not claim packaged Today ordering from a headless pass.

## Gotchas

- An item that is both Reading and Shortlisted appears once. The continue source wins.
- Manual overrides exist only after a move or a hide. A fresh queue can look ordered before any override is stored.
- Removing a row from Today never clears its Shortlist mark or changes its reading state.
- A new automatic arrival is appended after the manual sequence. It does not take a manual slot.
- Recommendations are a separate source. They never enter Continue or Shortlist counts.
