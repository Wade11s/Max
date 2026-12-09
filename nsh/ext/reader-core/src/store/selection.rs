use rusqlite::{Connection, params};

use crate::domain::{
    AgentCitationInput, CitationAnchor, ContentId, CoreError, ResourceId, Result, RuneRange,
    SelectionInput, SelectionOutcome, TaskId, VersionId, now_ms,
};

use super::Store;

impl Store {
    pub fn save_selection(&self, input: &SelectionInput) -> Result<SelectionOutcome> {
        let mut conn = self.connect()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let resource = ResourceId::new()?;
        let anchor = insert_passage(self, &tx, &resource, input, None)?;
        let revision = now_ms();
        tx.commit()?;
        Ok(SelectionOutcome {
            resource_id: resource.to_string(),
            anchor,
            revision,
            invalidations: vec![format!("reader:{}", input.item_id)],
        })
    }

    pub fn save_agent_citation(&self, input: &AgentCitationInput) -> Result<SelectionOutcome> {
        if input.claim_text.trim().is_empty() {
            return Err(CoreError::invalid("citation claim text is empty"));
        }
        let mut conn = self.connect()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let resource = ResourceId::new()?;
        let anchor = insert_agent_citation(self, &tx, &resource, input, None)?;
        let revision = now_ms();
        tx.commit()?;
        Ok(SelectionOutcome {
            resource_id: resource.to_string(),
            anchor,
            revision,
            invalidations: vec![format!("reader:{}", input.selection.item_id)],
        })
    }

    fn anchor(&self, conn: &Connection, input: &SelectionInput) -> Result<CitationAnchor> {
        ContentId::parse(&input.item_id)?;
        VersionId::parse(&input.version_id)?;
        crate::domain::BlockId::parse(&input.block_id)?;
        let block = self.block(conn, &input.block_id)?;
        if block.content_id != input.item_id || block.version_id != input.version_id {
            return Err(CoreError::conflict(
                "selection block does not belong to the item version",
            ));
        }
        let version = self.version(conn, &input.version_id)?;
        if version.content_id != input.item_id {
            return Err(CoreError::conflict("version does not belong to the item"));
        }
        if version.state != "succeeded" {
            return Err(CoreError::conflict(
                "citations require a finalized successful version",
            ));
        }
        let range = RuneRange::new(input.start_rune, input.end_rune)?;
        if range.start < block.start_rune || range.end > block.end_rune {
            return Err(CoreError::invalid(format!(
                "range {}..{} is outside block {}..{}",
                range.start, range.end, block.start_rune, block.end_rune
            )));
        }
        let normalized = String::from_utf8(self.blob_bytes(&version.normalized_hash)?)
            .map_err(|error| CoreError::store(format!("normalized blob is not UTF-8: {error}")))?;
        let quote = range.slice(&normalized)?;
        let block_quote = RuneRange::new(block.start_rune, block.end_rune)?.slice(&normalized)?;
        let local_start = range.start - block.start_rune;
        let local_end = range.end - block.start_rune;
        if RuneRange::new(local_start, local_end)?.slice(&block_quote)? != quote {
            return Err(CoreError::conflict(
                "selection quote does not match its block",
            ));
        }
        Ok(CitationAnchor {
            version_id: input.version_id.clone(),
            block_id: input.block_id.clone(),
            start_rune: input.start_rune,
            end_rune: input.end_rune,
            quote,
            page: block.page,
        })
    }
}

fn insert_passage(
    store: &Store,
    tx: &Connection,
    resource: &ResourceId,
    input: &SelectionInput,
    quote_override: Option<&str>,
) -> Result<CitationAnchor> {
    let anchor = store.anchor(tx, input)?;
    let now = now_ms();
    tx.execute(
        "INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?1, 'passage', ?2)",
        params![resource.as_str(), now],
    )?;
    if let Some(quote) = quote_override {
        if quote != anchor.quote {
            return Err(CoreError::conflict(
                "citation quote does not match the normalized range",
            ));
        }
    }
    tx.execute(
        "INSERT INTO passages(
            resource_id, content_id, version_id, block_id, quote,
            start_char, end_char, page, created_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            resource.as_str(),
            input.item_id,
            input.version_id,
            input.block_id,
            anchor.quote,
            anchor.start_rune as i64,
            anchor.end_rune as i64,
            anchor.page,
            now,
        ],
    )?;
    Ok(anchor)
}

fn insert_agent_citation(
    store: &Store,
    tx: &Connection,
    resource: &ResourceId,
    input: &AgentCitationInput,
    quote_override: Option<&str>,
) -> Result<CitationAnchor> {
    let selection = &input.selection;
    let anchor = store.anchor(tx, selection)?;
    let now = now_ms();
    let task = TaskId::new()?;
    tx.execute(
        "INSERT INTO agent_tasks(
            task_id, kind, state, agent_id, provider, model, language,
            idempotency_key, content_id, parent_task_id, result_resource_id,
            attempts, error_code, error_message, created_at_ms, updated_at_ms,
            started_at_ms, first_result_ms, runtime_provider, runtime_model,
            runtime_response_model
         ) VALUES (
            ?1, 'summarize', 'succeeded', 'slice1-fixture', 'fixture', 'fixture', 'en',
            ?2, ?3, '', ?4, 1, '', '', ?5, ?5, ?5, ?5, 'fixture', 'fixture', 'fixture'
         )",
        params![
            task.as_str(),
            format!("slice1-fixture:{}", task.as_str()),
            selection.item_id,
            resource.as_str(),
            now
        ],
    )?;
    if let Some(quote) = quote_override {
        if quote != anchor.quote {
            return Err(CoreError::conflict(
                "citation quote does not match the normalized range",
            ));
        }
    }
    let version = tx.query_row(
        "SELECT COALESCE(MAX(version), 0) + 1 FROM summaries WHERE content_id = ?1",
        params![selection.item_id],
        |row| row.get::<_, i64>(0),
    )?;
    tx.execute(
        "INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?1, 'summary', ?2)",
        params![resource.as_str(), now],
    )?;
    tx.execute(
        "INSERT INTO summaries(
            summary_resource_id, content_id, task_id, version, agent_id,
            model_id, language, partial, coverage, created_at_ms
         ) VALUES (?1, ?2, ?3, ?4, 'slice1-fixture', 'fixture', 'en', 0, '', ?5)",
        params![
            resource.as_str(),
            selection.item_id,
            task.as_str(),
            version,
            now
        ],
    )?;
    tx.execute(
        "INSERT INTO summary_claims(summary_resource_id, ordinal, text) VALUES (?1, 0, ?2)",
        params![resource.as_str(), input.claim_text],
    )?;
    tx.execute(
        "INSERT INTO summary_citations(
            summary_resource_id, claim_ordinal, ordinal, version_id, block_id,
            quote, start_char, end_char, page
         ) VALUES (?1, 0, 0, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            resource.as_str(),
            selection.version_id,
            selection.block_id,
            anchor.quote,
            anchor.start_rune as i64,
            anchor.end_rune as i64,
            anchor.page,
        ],
    )?;
    Ok(anchor)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{AgentCitationInput, Document, Paragraph, SourceKind};
    use crate::ingest::Canonical;

    fn fixture() -> (tempfile::TempDir, Store, String, String, String) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path()).unwrap();
        store.open().unwrap();
        let long = "ALPHA marker 🙂 beta 中文 gamma delta citation target OMEGA. This is enough generated article content to pass the normal document quality checks with many words and two paragraphs.".to_owned();
        let second = "Second paragraph stays plain for pointer and keyboard selection with enough additional words to pass quality checks.".to_owned();
        let paragraphs = vec![
            Paragraph {
                text: long,
                page: None,
                kind: crate::domain::BlockKind::Paragraph,
            },
            Paragraph {
                text: second,
                page: None,
                kind: crate::domain::BlockKind::Paragraph,
            },
        ];
        let text = paragraphs
            .iter()
            .map(|p| p.text.clone())
            .collect::<Vec<_>>()
            .join("\n\n");
        let document = Document {
            source_kind: SourceKind::Html,
            content_type: "blog".to_owned(),
            title: "Fixture".to_owned(),
            author: String::new(),
            source: "fixture".to_owned(),
            parser: "fixture".to_owned(),
            sanitizer: "fixture".to_owned(),
            retrieval: "{}".to_owned(),
            text,
            paragraphs,
        };
        let canonical = Canonical {
            url: "https://example.com/fixture".to_owned(),
            fetch_url: "https://example.com/fixture".to_owned(),
            aliases: vec!["https://example.com/fixture".to_owned()],
            content_type: "blog".to_owned(),
            source: "fixture".to_owned(),
        };
        let outcome = store
            .store_document(&canonical, b"original fixture", &document, false)
            .unwrap();
        let snapshot = store.reader_snapshot(&outcome.item.id).unwrap();
        let block = snapshot.blocks[0].clone();
        (dir, store, outcome.item.id, block.id, snapshot.version_id)
    }

    #[test]
    fn passage_and_agent_citation_persist_the_same_range() {
        let (_dir, store, item_id, block_id, version_id) = fixture();
        let block = store.block(&store.connect().unwrap(), &block_id).unwrap();
        let start = block.start_rune + 35;
        let input = SelectionInput {
            item_id: item_id.clone(),
            version_id: version_id.clone(),
            block_id: block_id.clone(),
            start_rune: start,
            end_rune: start + 15,
        };
        let passage = store.save_selection(&input).unwrap();
        assert_eq!(passage.anchor.quote, "citation target");
        let citation = store
            .save_agent_citation(&AgentCitationInput {
                selection: input,
                claim_text: "Fixture claim".to_owned(),
            })
            .unwrap();
        assert_eq!(citation.anchor, passage.anchor);
        let snapshot = store.reader_snapshot(&item_id).unwrap();
        assert_eq!(snapshot.passages.last().unwrap(), &passage.anchor);
        assert!(snapshot.agent_citations.contains(&citation.anchor));
    }

    #[test]
    fn quote_mismatch_rolls_back_every_sibling_write() {
        let (_dir, store, item_id, block_id, version_id) = fixture();
        let block = store.block(&store.connect().unwrap(), &block_id).unwrap();
        let input = SelectionInput {
            item_id: item_id.clone(),
            version_id: version_id.clone(),
            block_id: block_id.clone(),
            start_rune: block.start_rune + 35,
            end_rune: block.start_rune + 50,
        };
        let resource = ResourceId::new().unwrap();
        let result = (|| {
            let mut conn = store.connect().unwrap();
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .unwrap();
            let result = insert_passage(&store, &tx, &resource, &input, Some("wrong quote"));
            assert!(result.is_err());
            tx.rollback().unwrap();
            result
        })();
        assert!(result.is_err());
        let conn = store.connect().unwrap();
        let count = conn
            .query_row(
                "SELECT COUNT(*) FROM resources WHERE resource_id = ?1",
                params![resource.as_str()],
                |row| row.get::<_, i64>(0),
            )
            .unwrap();
        assert_eq!(count, 0);
        let citations = conn
            .query_row("SELECT COUNT(*) FROM summary_citations", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap();
        assert_eq!(citations, 0);
    }

    #[test]
    fn stale_version_and_out_of_block_ranges_fail_closed() {
        let (_dir, store, item_id, block_id, version_id) = fixture();
        let block = store.block(&store.connect().unwrap(), &block_id).unwrap();
        let stale = SelectionInput {
            item_id: item_id.clone(),
            version_id: VersionId::new().unwrap().to_string(),
            block_id: block_id.clone(),
            start_rune: block.start_rune,
            end_rune: block.start_rune + 1,
        };
        assert!(store.save_selection(&stale).is_err());
        let outside = SelectionInput {
            item_id,
            version_id,
            block_id,
            start_rune: block.start_rune,
            end_rune: block.end_rune + 1,
        };
        assert!(store.save_selection(&outside).is_err());
    }
}
