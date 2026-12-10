# Slice 3A native Notes contract

> Status: superseded by the pure TypeScript implementation. Notes now use the JSON generation store, not SQLite; this contract is kept as history.

`ReaderCore.saveNote` creates or edits a note in one immediate SQLite transaction. New notes create `resources(kind='note')`, `notes`, and revision 1 in `note_revisions`. Edits require `expectedRevision`, use a guarded `UPDATE ... WHERE revision = expected`, and append the next revision with its parent. A stale revision returns `conflict` without changing either table. Empty title plus empty Markdown is invalid. Notes retain the current `contentId`; an edit cannot move one to another item.

`ReaderCore.notesSnapshot(contentId)` returns at most 50 notes ordered by update time and at most 200 source links ordered by note/resource ID. `hasMoreNotes` and `hasMoreLinks` make truncation visible. The link query joins `resources`, `passages`, and `highlights`, preserving the version-bound quote, rune range and page.

`ReaderCore.linkNoteToPassage` accepts a note ID plus item/version/block/rune coordinates, not quote text. Rust resolves the already persisted passage and inserts `note_links` with `ON CONFLICT DO NOTHING`. Repeating the same link is a no-op. Cross-item source links remain possible because notes may reference resources beyond their primary content item, matching the legacy schema.

The native UI is an inline editor in the Details pane. It supports New note, New note + link selection, Edit, Link selection, Cancel and Save. The editor remains open on a conflict and displays the native error. TSX submits title, Markdown and expected revision only; it never manufactures stored passage quotes.
