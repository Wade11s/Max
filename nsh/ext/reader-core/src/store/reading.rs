use rusqlite::{Connection, params};

use crate::domain::{
    ContentId, CoreError, EventId, ItemSummary, ReaderSnapshot, ReadingAction, ReadingCommandInput,
    Result, now_ms,
};

use super::Store;

impl Store {
    pub fn reading_command(&self, input: &ReadingCommandInput) -> Result<ReaderSnapshot> {
        ContentId::parse(&input.item_id)?;
        let now = now_ms();
        let mut conn = self.connect()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut item = self.item(&tx, &input.item_id)?;
        let previous = item.clone();
        let kind = input.action;
        match kind {
            ReadingAction::Open => {
                if item.reading_state == "unread" {
                    item.reading_state = "reading".to_owned();
                }
                item.last_opened_at_ms = Some(now);
                mark_triaged(&mut item, now);
            }
            ReadingAction::Progress => {
                let bps = input
                    .progress_bps
                    .ok_or_else(|| CoreError::invalid("progress requires basis points"))?;
                if !(0..=10000).contains(&bps) {
                    return Err(CoreError::invalid("progress must be within 0..10000"));
                }
                item.progress_bps = bps;
            }
            ReadingAction::Finish => {
                if item.reading_state == "finished" {
                    return Err(CoreError::conflict("content is already finished"));
                }
                let completion = input.completion_kind.as_deref().unwrap_or("read");
                if completion != "read" && completion != "skimmed" {
                    return Err(CoreError::invalid(
                        "completion kind must be read or skimmed",
                    ));
                }
                item.reading_state = "finished".to_owned();
                item.completion_kind = completion.to_owned();
                item.completed_at_ms = Some(now);
                item.progress_bps = 10000;
                mark_triaged(&mut item, now);
            }
            ReadingAction::Reopen => {
                if item.reading_state != "finished" {
                    return Err(CoreError::conflict("content is not finished"));
                }
                item.reading_state = "reading".to_owned();
                item.completion_kind = String::new();
                item.completed_at_ms = None;
            }
            ReadingAction::Archive => {
                let archived = input.archived.unwrap_or(true);
                if archived && item.archived_at_ms.is_none() {
                    item.archived_at_ms = Some(now);
                    mark_triaged(&mut item, now);
                } else if !archived {
                    item.archived_at_ms = None;
                }
            }
            ReadingAction::Shortlist => {
                let shortlisted = input.shortlisted.unwrap_or(true);
                if shortlisted && item.shortlisted_at_ms.is_none() {
                    item.shortlisted_at_ms = Some(now);
                    mark_triaged(&mut item, now);
                } else if !shortlisted {
                    item.shortlisted_at_ms = None;
                }
            }
            ReadingAction::Plan => {
                item.planned_for_ms = input.planned_for_ms;
            }
            ReadingAction::Triage => {
                mark_triaged(&mut item, now);
            }
        }
        item.updated_at_ms = now;
        update_reading_state(&tx, &item, &previous)?;
        let event = EventId::new()?;
        tx.execute(
            "INSERT INTO reading_events(
                event_id, content_id, kind, at_ms, state, completion_kind,
                progress_bps, archived, shortlisted
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                event.as_str(),
                item.id,
                action_name(kind),
                now,
                item.reading_state,
                item.completion_kind,
                item.progress_bps,
                item.archived_at_ms.is_some(),
                item.shortlisted_at_ms.is_some(),
            ],
        )?;
        tx.commit()?;
        self.reader_snapshot(&item.id)
    }
}

fn action_name(action: ReadingAction) -> &'static str {
    match action {
        ReadingAction::Open => "open",
        ReadingAction::Progress => "progress",
        ReadingAction::Finish => "finish",
        ReadingAction::Reopen => "reopen",
        ReadingAction::Archive => "archive",
        ReadingAction::Shortlist => "shortlist",
        ReadingAction::Plan => "plan",
        ReadingAction::Triage => "triage",
    }
}

fn mark_triaged(item: &mut ItemSummary, now: i64) {
    if item.triaged_at_ms.is_none() {
        item.triaged_at_ms = Some(now);
    }
}

fn update_reading_state(
    conn: &Connection,
    item: &ItemSummary,
    previous: &ItemSummary,
) -> Result<()> {
    let changed = conn.execute(
        "UPDATE content_items SET
            reading_state = ?1, completion_kind = ?2, progress_bps = ?3,
            last_opened_at_ms = ?4, completed_at_ms = ?5, archived_at_ms = ?6,
            triaged_at_ms = ?7, shortlisted_at_ms = ?8, planned_for_ms = ?9,
            updated_at_ms = ?10
         WHERE content_id = ?11 AND updated_at_ms = ?12 AND reading_state = ?13",
        params![
            item.reading_state,
            item.completion_kind,
            item.progress_bps,
            item.last_opened_at_ms,
            item.completed_at_ms,
            item.archived_at_ms,
            item.triaged_at_ms,
            item.shortlisted_at_ms,
            item.planned_for_ms,
            item.updated_at_ms,
            item.id,
            previous.updated_at_ms,
            previous.reading_state,
        ],
    )?;
    if changed != 1 {
        return Err(CoreError::conflict("reading state changed concurrently"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{BlockKind, Document, Paragraph, SourceKind};
    use crate::ingest::Canonical;

    fn fixture() -> (tempfile::TempDir, Store, String) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path()).unwrap();
        store.open().unwrap();
        let paragraphs = vec![Paragraph {
            text: "A complete generated article body with enough words to form a meaningful document for reading state tests, without using any licensed corpus content or external data.".to_owned(),
            page: None,
            kind: BlockKind::Paragraph,
        }];
        let document = Document {
            source_kind: SourceKind::Html,
            content_type: "blog".to_owned(),
            title: "Reading fixture".to_owned(),
            author: String::new(),
            source: "fixture".to_owned(),
            parser: "fixture".to_owned(),
            sanitizer: "fixture".to_owned(),
            retrieval: "{}".to_owned(),
            text: paragraphs[0].text.clone(),
            paragraphs,
        };
        let canonical = Canonical {
            url: "https://example.com/reading".to_owned(),
            fetch_url: "https://example.com/reading".to_owned(),
            aliases: vec!["https://example.com/reading".to_owned()],
            content_type: "blog".to_owned(),
            source: "fixture".to_owned(),
        };
        let item = store
            .store_document(&canonical, b"reading fixture", &document, false)
            .unwrap()
            .item;
        (dir, store, item.id)
    }

    fn command(item_id: String, action: ReadingAction) -> ReadingCommandInput {
        ReadingCommandInput {
            item_id,
            action,
            progress_bps: None,
            completion_kind: None,
            planned_for_ms: None,
            archived: None,
            shortlisted: None,
        }
    }

    #[test]
    fn transitions_update_content_and_append_events_atomically() {
        let (_dir, store, item_id) = fixture();
        store
            .reading_command(&command(item_id.clone(), ReadingAction::Open))
            .unwrap();
        store
            .reading_command(&command(item_id.clone(), ReadingAction::Shortlist))
            .unwrap();
        let mut finish = command(item_id.clone(), ReadingAction::Finish);
        finish.completion_kind = Some("skimmed".to_owned());
        let snapshot = store.reading_command(&finish).unwrap();
        assert_eq!(snapshot.item.reading_state, "finished");
        assert_eq!(snapshot.item.completion_kind, "skimmed");
        assert_eq!(snapshot.item.progress_bps, 10000);
        let conn = store.connect().unwrap();
        let events = conn
            .query_row(
                "SELECT COUNT(*) FROM reading_events WHERE content_id = ?1",
                params![item_id],
                |row| row.get::<_, i64>(0),
            )
            .unwrap();
        assert_eq!(events, 3);
        let last = conn
            .query_row(
                "SELECT kind, state, completion_kind, progress_bps FROM reading_events
             WHERE content_id = ?1 ORDER BY at_ms DESC, event_id DESC LIMIT 1",
                params![item_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            last,
            (
                "finish".to_owned(),
                "finished".to_owned(),
                "skimmed".to_owned(),
                10000
            )
        );
    }

    #[test]
    fn invalid_transition_rolls_back_content_and_event() {
        let (_dir, store, item_id) = fixture();
        let error = store
            .reading_command(&command(item_id.clone(), ReadingAction::Reopen))
            .unwrap_err();
        assert_eq!(error.code, "conflict");
        let snapshot = store.reader_snapshot(&item_id).unwrap();
        assert_eq!(snapshot.item.reading_state, "unread");
        let conn = store.connect().unwrap();
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM reading_events", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}
