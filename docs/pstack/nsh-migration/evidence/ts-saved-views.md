# Pure TypeScript saved views and settings evidence

Status: implemented, independently reviewed PASS, and behaviorally verified in isolation. Not committed because Git access to the main repository config is still denied by macOS.

## Scope

- `LibraryStateV1` now includes `savedViews` and `settings`.
- Saved views preserve legacy names, content type, reading state, optional tag, newest/oldest ordering, pin timestamp and create/update timestamps.
- Saving with no ID updates the existing ASCII-case-insensitive name, matching SQLite `NOCASE`; a different owner's name conflicts. Unicode names that SQLite treats as distinct remain distinct.
- Deleting a tag leaves an orphaned saved-view filter, as legacy has no saved-view tag foreign key. It opens and filters to no matching assignments rather than invalidating the library.
- Manual Library filters and saved views query the real generation store. Tag changes refresh filtered results.
- Generic settings are stored durably. Agent disclosure requires explicit confirmation and defaults accept only Pi/fx for the three existing task kinds.

## Verification

- Core saved views/settings: 9/9 passed. Covers create/update, normalization, collisions, invalid filters, pin ordering, persistence, manual/tag filtering, settings, disclosure/defaults, orphaned tags and stale-threshold behavior.
- Offline converter: 8/8 Python tests passed after adding `saved_views` and `settings` fixtures.
- All nine preserved schema-5 libraries were reconverted to `runs/ts-offline-migration-v2`; every state validated and opened through the real TypeScript `GenerationStore`, including 1,000 and 25 item libraries.
- Headless application: 14 passed and the same two explicitly BLOCKED skips. The added saved-view journey saves, pins, applies, filters, reloads service state and deletes.
- Tags/Relations headless: 3/3 passed after refreshing filtered items on Tag changes.
- Real macOS saved views: 1/1 passed. This found and fixed an NSH desktop requirement for explicit `Select` triggers; the final journey uses the visible native controls.
- Original real macOS suite: 12/12 passed after upgrading only the isolated old fixture to include newly introduced collections. An initial hand-upgrade missed older Tags/Agent collections, failed closed, and was not counted as a product run; the complete fixture then passed validation before the successful suite.
- Independent review: PASS after all blocking findings were corrected. See `../review/ts-saved-views-agent-review.md`.

Logs are under `.scratch/nsh-migration/logs/ts-saved-views-*`. No real user data or main worktree files were used.

## Limits

- Library reads retain the existing 30-item UI bound; full pagination is not added by this unit.
- Agent Summary/Chat UI and restart journeys are separate work. Disclosure/settings behavior is ready, but no live Agent UI pass is claimed.
- Saved-view UI has headless and real-macOS evidence, not yet packaged-app evidence.
- Git commits remain blocked by the documented `EPERM` on `/Users/hwj/Desktop/SI/Max/.git/config`.
