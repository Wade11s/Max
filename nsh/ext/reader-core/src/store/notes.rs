use rusqlite::{OptionalExtension, params};

use crate::domain::{
    ContentId, CoreError, LinkNoteInput, Note, NoteId, NoteLink, NotesSnapshot, ResourceId, Result,
    SaveNoteInput, now_ms,
};

use super::Store;

const NOTE_COLUMNS: &str =
    "note_id, resource_id, content_id, title, markdown, revision, created_at_ms, updated_at_ms";

impl Store {
    pub fn save_note(&self, input: &SaveNoteInput) -> Result<Note> {
        if input.title.trim().is_empty() && input.markdown.trim().is_empty() {
            return Err(CoreError::invalid("note has no title or markdown"));
        }
        ContentId::parse(input.content_id.clone())?;
        let mut conn = self.connect()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let now = now_ms();
        let note = if let Some(raw_id) = &input.note_id {
            NoteId::parse(raw_id.clone())?;
            let expected = input.expected_revision.ok_or_else(|| {
                CoreError::invalid("editing a note requires its expected revision")
            })?;
            let current = tx.query_row(
                &format!("SELECT {NOTE_COLUMNS} FROM notes WHERE note_id = ?1"),
                params![raw_id],
                note_row,
            )?;
            if current.revision != expected {
                return Err(CoreError::conflict(format!(
                    "note revision conflict: expected {expected}, current {}",
                    current.revision
                )));
            }
            if current.content_id != input.content_id {
                return Err(CoreError::conflict(
                    "note edit cannot move it to another content item",
                ));
            }
            let changed = tx.execute(
                "UPDATE notes SET title = ?1, markdown = ?2, revision = revision + 1,
                 updated_at_ms = ?3 WHERE note_id = ?4 AND revision = ?5",
                params![input.title, input.markdown, now, raw_id, expected],
            )?;
            if changed != 1 {
                return Err(CoreError::conflict(
                    "note changed before the edit committed",
                ));
            }
            tx.execute(
                "INSERT INTO note_revisions(
                    note_id, revision, parent_revision, title, markdown, origin, task_id, created_at_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, 'human', '', ?6)",
                params![raw_id, expected + 1, expected, input.title, input.markdown, now],
            )?;
            Note {
                revision: expected + 1,
                title: input.title.clone(),
                markdown: input.markdown.clone(),
                updated_at_ms: now,
                ..current
            }
        } else {
            if input.expected_revision.is_some() {
                return Err(CoreError::invalid(
                    "a new note cannot have an expected revision",
                ));
            }
            let exists = tx.query_row(
                "SELECT 1 FROM content_items WHERE content_id = ?1",
                params![input.content_id],
                |_| Ok(1),
            )?;
            if exists != 1 {
                return Err(CoreError::not_found("note content item was not found"));
            }
            let id = NoteId::new()?;
            let resource = ResourceId::new()?;
            tx.execute(
                "INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?1, 'note', ?2)",
                params![resource.as_str(), now],
            )?;
            tx.execute(
                &format!(
                    "INSERT INTO notes({NOTE_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)"
                ),
                params![
                    id.as_str(),
                    resource.as_str(),
                    input.content_id,
                    input.title,
                    input.markdown,
                    now
                ],
            )?;
            tx.execute(
                "INSERT INTO note_revisions(
                    note_id, revision, parent_revision, title, markdown, origin, task_id, created_at_ms
                 ) VALUES (?1, 1, 0, ?2, ?3, 'human', '', ?4)",
                params![id.as_str(), input.title, input.markdown, now],
            )?;
            Note {
                id: id.to_string(),
                resource_id: resource.to_string(),
                content_id: input.content_id.clone(),
                title: input.title.clone(),
                markdown: input.markdown.clone(),
                revision: 1,
                created_at_ms: now,
                updated_at_ms: now,
            }
        };
        tx.commit()?;
        Ok(note)
    }

    pub fn link_note_to_passage(&self, input: &LinkNoteInput) -> Result<NotesSnapshot> {
        NoteId::parse(input.note_id.clone())?;
        ContentId::parse(input.selection.item_id.clone())?;
        let mut conn = self.connect()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let content_id = tx.query_row(
            "SELECT content_id FROM notes WHERE note_id = ?1",
            params![input.note_id],
            |row| row.get::<_, String>(0),
        )?;
        let resource = tx
            .query_row(
                "SELECT resource_id FROM passages
                 WHERE content_id = ?1 AND version_id = ?2 AND block_id = ?3
                   AND start_char = ?4 AND end_char = ?5",
                params![
                    input.selection.item_id,
                    input.selection.version_id,
                    input.selection.block_id,
                    input.selection.start_rune as i64,
                    input.selection.end_rune as i64
                ],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .ok_or_else(|| CoreError::not_found("the selected passage was not found"))?;
        tx.execute(
            "INSERT INTO note_links(note_id, resource_id, created_at_ms) VALUES (?1, ?2, ?3)
             ON CONFLICT(note_id, resource_id) DO NOTHING",
            params![input.note_id, resource, now_ms()],
        )?;
        tx.commit()?;
        self.notes_snapshot(&content_id)
    }

    pub fn notes_snapshot(&self, content_id: &str) -> Result<NotesSnapshot> {
        ContentId::parse(content_id.to_owned())?;
        let conn = self.connect()?;
        let mut statement = conn.prepare(&format!(
            "SELECT {NOTE_COLUMNS} FROM notes WHERE content_id = ?1
             ORDER BY updated_at_ms DESC, note_id DESC LIMIT 51"
        ))?;
        let notes = statement
            .query_map(params![content_id], note_row)?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(statement);
        let has_more_notes = notes.len() > 50;
        let notes = notes.into_iter().take(50).collect::<Vec<_>>();
        let mut statement = conn.prepare(
            "SELECT l.note_id, l.resource_id,
                    CASE WHEN r.kind = 'content_item' THEN 'content' ELSE r.kind END,
                    CASE WHEN r.kind = 'content_item' THEN r.resource_id
                         ELSE COALESCE(p.content_id, h.content_id, '') END,
                    COALESCE(p.version_id, h.version_id, ''),
                    COALESCE(p.block_id, h.block_id, ''),
                    COALESCE(p.quote, h.quote, ''),
                    COALESCE(p.start_char, h.start_char, 0),
                    COALESCE(p.end_char, h.end_char, 0),
                    COALESCE(p.page, h.page), l.created_at_ms
             FROM note_links l
             JOIN notes n ON n.note_id = l.note_id
             JOIN resources r ON r.resource_id = l.resource_id
             LEFT JOIN passages p ON p.resource_id = l.resource_id
             LEFT JOIN highlights h ON h.resource_id = l.resource_id
             WHERE n.content_id = ?1
             ORDER BY l.note_id ASC, l.resource_id ASC LIMIT 201",
        )?;
        let links = statement
            .query_map(params![content_id], |row| {
                Ok(NoteLink {
                    note_id: row.get(0)?,
                    resource_id: row.get(1)?,
                    kind: row.get(2)?,
                    content_id: row.get(3)?,
                    version_id: row.get(4)?,
                    block_id: row.get(5)?,
                    quote: row.get(6)?,
                    start_rune: row.get(7)?,
                    end_rune: row.get(8)?,
                    page: row.get(9)?,
                    created_at_ms: row.get(10)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let has_more_links = links.len() > 200;
        Ok(NotesSnapshot {
            notes,
            links: links.into_iter().take(200).collect(),
            has_more_notes,
            has_more_links,
        })
    }
}

fn note_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: row.get(0)?,
        resource_id: row.get(1)?,
        content_id: row.get(2)?,
        title: row.get(3)?,
        markdown: row.get(4)?,
        revision: row.get(5)?,
        created_at_ms: row.get(6)?,
        updated_at_ms: row.get(7)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{BlockKind, Document, Paragraph, SelectionInput, SourceKind};
    use crate::ingest::Canonical;

    fn fixture() -> (tempfile::TempDir, Store, SelectionInput) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path()).unwrap();
        store.open().unwrap();
        let first = "A native note links this exact citation target with emoji 🙂 and 中文 text."
            .to_owned();
        let second = "The second paragraph contains enough original words to pass the document quality gate.".to_owned();
        let document = Document {
            source_kind: SourceKind::Html,
            content_type: "blog".to_owned(),
            title: "Notes fixture".to_owned(),
            author: String::new(),
            source: "fixture".to_owned(),
            parser: "fixture".to_owned(),
            sanitizer: "fixture".to_owned(),
            retrieval: "{}".to_owned(),
            text: format!("{first}\n\n{second}"),
            paragraphs: vec![first, second]
                .into_iter()
                .map(|text| Paragraph {
                    text,
                    page: None,
                    kind: BlockKind::Paragraph,
                })
                .collect(),
        };
        let canonical = Canonical {
            url: "https://example.com/notes".to_owned(),
            fetch_url: "https://example.com/notes".to_owned(),
            aliases: vec!["https://example.com/notes".to_owned()],
            content_type: "blog".to_owned(),
            source: "fixture".to_owned(),
        };
        let outcome = store
            .store_document(&canonical, b"original fixture", &document, false)
            .unwrap();
        let snapshot = store.reader_snapshot(&outcome.item.id).unwrap();
        let block = &snapshot.blocks[0];
        let start = block.text.find("citation target").unwrap();
        let start_rune = block.start_rune + block.text[..start].chars().count();
        (
            dir,
            store,
            SelectionInput {
                item_id: outcome.item.id,
                version_id: snapshot.version_id,
                block_id: block.id.clone(),
                start_rune,
                end_rune: start_rune + "citation target".chars().count(),
            },
        )
    }

    #[test]
    fn create_edit_link_and_reopen_preserve_notes_and_history() {
        let (dir, store, selection) = fixture();
        let passage = store.save_selection(&selection).unwrap();
        let note = store
            .save_note(&SaveNoteInput {
                note_id: None,
                content_id: selection.item_id.clone(),
                title: "Native note".to_owned(),
                markdown: "First revision".to_owned(),
                expected_revision: None,
            })
            .unwrap();
        assert_eq!(note.revision, 1);
        let linked = store
            .link_note_to_passage(&LinkNoteInput {
                note_id: note.id.clone(),
                selection: selection.clone(),
            })
            .unwrap();
        assert_eq!(linked.links.len(), 1);
        assert_eq!(linked.links[0].resource_id, passage.resource_id);
        assert_eq!(linked.links[0].quote, "citation target");
        let again = store
            .link_note_to_passage(&LinkNoteInput {
                note_id: note.id.clone(),
                selection: selection.clone(),
            })
            .unwrap();
        assert_eq!(again.links.len(), 1);
        let edited = store
            .save_note(&SaveNoteInput {
                note_id: Some(note.id.clone()),
                content_id: selection.item_id.clone(),
                title: "Native note edited".to_owned(),
                markdown: "Second revision".to_owned(),
                expected_revision: Some(1),
            })
            .unwrap();
        assert_eq!(edited.revision, 2);
        let reopened = Store::new(dir.path()).unwrap();
        reopened.open().unwrap();
        let snapshot = reopened.notes_snapshot(&selection.item_id).unwrap();
        assert_eq!(snapshot.notes[0].title, "Native note edited");
        assert_eq!(snapshot.notes[0].revision, 2);
        assert_eq!(snapshot.links.len(), 1);
        let conn = reopened.connect().unwrap();
        let revisions = conn
            .query_row(
                "SELECT COUNT(*) FROM note_revisions WHERE note_id = ?1",
                params![note.id],
                |row| row.get::<_, i64>(0),
            )
            .unwrap();
        assert_eq!(revisions, 2);
    }

    #[test]
    fn stale_revision_and_empty_note_fail_without_writes() {
        let (_dir, store, selection) = fixture();
        let note = store
            .save_note(&SaveNoteInput {
                note_id: None,
                content_id: selection.item_id.clone(),
                title: "Original".to_owned(),
                markdown: "One".to_owned(),
                expected_revision: None,
            })
            .unwrap();
        let stale = store.save_note(&SaveNoteInput {
            note_id: Some(note.id.clone()),
            content_id: selection.item_id.clone(),
            title: "Stale".to_owned(),
            markdown: "Two".to_owned(),
            expected_revision: Some(2),
        });
        assert_eq!(stale.unwrap_err().code, "conflict");
        let empty = store.save_note(&SaveNoteInput {
            note_id: None,
            content_id: selection.item_id.clone(),
            title: "  ".to_owned(),
            markdown: "\n".to_owned(),
            expected_revision: None,
        });
        assert_eq!(empty.unwrap_err().code, "invalid");
        let snapshot = store.notes_snapshot(&selection.item_id).unwrap();
        assert_eq!(snapshot.notes, vec![note]);
        let conn = store.connect().unwrap();
        let revisions = conn
            .query_row("SELECT COUNT(*) FROM note_revisions", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap();
        assert_eq!(revisions, 1);
    }
}
