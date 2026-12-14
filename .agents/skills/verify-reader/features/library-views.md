# Library views

Library is the complete catalog of captured items. It loads a bounded page, filters through controls and saved views, and opens the selected item's Details pane and Reader. Saved views store filters and sort under a name.

## Sub-features

- `library-open` shows items in a bounded list and loads more on demand.
- `library-filter` filters by type, state, and tag query through the library query.
- `library-save-view` saves the current filters and sort under a name.
- `library-apply-view` reapplies a saved view.
- `library-pin-view` pins a saved view.
- `library-delete-view` deletes a saved view without deleting its items.
- `library-detail` exposes reading controls, tags, and Open in Reader for the selected item.

## How to get to it (user POV)

- Choose `Library` in the left navigation (`nav-library-button`).
- Use the Library controls to filter, search, and sort. Focus Search with `mod+f` on macOS.
- Enter a saved view name and save the current filters. Choose a saved view to apply it, pin or unpin it, or delete it.
- Choose a row to select it. Use the Details pane or open it in the Reader.
- Load more with `library-load-more` when the bounded page fills.

## Driving it

Preconditions:

- The suite runs through `tools/verify/run_nsh_tests.sh` with isolated stores.

- **Saved views on the real host.** Run `tools/verify/run_nsh_tests.sh --target macos --only saved-views`. The journey `macOS saved views filter, save, apply, pin and delete through the real service` in `nsh/.macos/App.saved-views.macos.test.tsx` drives the real controls end to end.
- **Saved view rules, core.** Run `tools/verify/run_nsh_tests.sh --only saved-views`. `nsh/src/core/saved-views.test.tsx` requires create, update by name, pin, reorder, and persist, and rejects name collisions and invalid filters without writes. It also requires saved views to filter and sort items including exact tag assignments.
- **Bounded list, headless.** Run `tools/verify/run_nsh_tests.sh --only App.test`. The journey `wide layout, bounded list, reader blocks, citation paints only when active` in `nsh/App.test.tsx` requires the bounded first page.
- **Search focus.** The macOS suite journey `mod+f focuses Search and mod+shift+t focuses New tag name on macOS` in `nsh/.macos/App.macos.test.tsx` covers the keyboard entry.

The packaged visual driver screenshots Library states, including a focused Search field in light and dark. It does not drive saved view clicks in the packaged bundle. The saved view click journey lives on the real macOS test host.

## Gotchas

- A saved view stores the filters active when it was saved, plus the sort. Clear a filter before assuming a view is wrong.
- Saved view names collide by case-insensitive comparison. Saving an existing name updates that view.
- Deleting a saved view has no undo and does not touch items.
- The library query is ephemeral. It never enters the saved view shape unless the user saves it.
- Deleting a tag preserves its orphaned saved-view filter. A filter that matches nothing shows an empty list, not an error.
