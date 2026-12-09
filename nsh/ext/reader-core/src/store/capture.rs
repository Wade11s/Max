use rusqlite::{Connection, OptionalExtension, params};

use crate::domain::{
    BlockId, CaptureOutcome, ContentId, CoreError, Document, Result, SourceKind, VersionId, now_ms,
};
use crate::ingest::{Canonical, canonicalize, extract_html, extract_pdf, fetch};

use super::{Store, block_anchor_for_capture};

impl Store {
    pub fn capture_url(&self, raw_url: &str) -> Result<CaptureOutcome> {
        self.capture_url_inner(raw_url, false)
    }

    pub fn retry_version(&self, item_id: &str) -> Result<CaptureOutcome> {
        ContentId::parse(item_id)?;
        let conn = self.connect()?;
        let item = self.item(&conn, item_id)?;
        if item.canonical_url.is_empty() {
            return Err(CoreError::invalid("this item has no URL to retry"));
        }
        self.capture_url_inner(&item.canonical_url, true)
    }

    fn capture_url_inner(&self, raw_url: &str, force_new_version: bool) -> Result<CaptureOutcome> {
        let canonical = canonicalize(raw_url)?;
        if !force_new_version {
            if let Some(item_id) = self.find_url_item(&canonical)? {
                return self.duplicate_outcome(&item_id);
            }
        }
        let fetched = fetch(
            &canonical.fetch_url,
            "MaxReader/0.1 (+https://github.com/Wade11s/Max)",
        )?;
        let mut final_canonical = canonicalize(&fetched.final_url).unwrap_or(canonical.clone());
        final_canonical.aliases.extend(canonical.aliases.clone());
        final_canonical.aliases.push(canonical.url.clone());
        final_canonical.aliases.sort();
        final_canonical.aliases.dedup();
        let is_pdf = fetched.media_type.eq_ignore_ascii_case("application/pdf")
            || fetched.bytes.starts_with(b"%PDF");
        let now = now_ms();
        let document = if is_pdf {
            extract_pdf(
                &fetched.bytes,
                &final_canonical.content_type,
                &final_canonical.fetch_url,
                now,
            )?
        } else {
            extract_html(
                &fetched.bytes,
                &final_canonical.fetch_url,
                &final_canonical.content_type,
                now,
            )?
        };
        self.store_document(
            &final_canonical,
            &fetched.bytes,
            &document,
            force_new_version,
        )
    }

    pub fn capture_pdf(&self, bytes: &[u8], file_name: &str) -> Result<CaptureOutcome> {
        let now = now_ms();
        let mut document = extract_pdf(bytes, "paper", "", now)?;
        if document.title == "PDF document" && !file_name.trim().is_empty() {
            document.title = file_name.trim().to_owned();
        }
        let canonical = Canonical {
            url: String::new(),
            fetch_url: String::new(),
            aliases: Vec::new(),
            content_type: "paper".to_owned(),
            source: String::new(),
        };
        self.store_document(&canonical, bytes, &document, false)
    }

    fn find_url_item(&self, canonical: &Canonical) -> Result<Option<String>> {
        let conn = self.connect()?;
        if !canonical.url.is_empty() {
            if let Some(id) = conn
                .query_row(
                    "SELECT content_id FROM content_items WHERE canonical_url = ?1 LIMIT 1",
                    params![canonical.url],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
            {
                return Ok(Some(id));
            }
        }
        for alias in &canonical.aliases {
            if let Some(id) = conn
                .query_row(
                    "SELECT v.content_id FROM content_version_aliases a
                 JOIN content_versions v ON v.version_id = a.version_id
                 WHERE a.alias = ?1 ORDER BY v.ordinal DESC LIMIT 1",
                    params![alias],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
            {
                return Ok(Some(id));
            }
        }
        Ok(None)
    }

    fn find_hash_item(&self, hash: &str) -> Result<Option<String>> {
        let conn = self.connect()?;
        Ok(conn
            .query_row(
                "SELECT content_id FROM content_versions WHERE original_hash = ?1
             ORDER BY ordinal DESC LIMIT 1",
                params![hash],
                |row| row.get::<_, String>(0),
            )
            .optional()?)
    }

    fn duplicate_outcome(&self, item_id: &str) -> Result<CaptureOutcome> {
        let conn = self.connect()?;
        let item = self.item(&conn, item_id)?;
        let version_id = if item.current_version_id.is_empty() {
            conn.query_row(
                "SELECT version_id FROM content_versions WHERE content_id = ?1
                 AND extraction_state = 'succeeded' ORDER BY ordinal DESC LIMIT 1",
                params![item_id],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .ok_or_else(|| CoreError::not_found("no successful version"))?
        } else {
            item.current_version_id.clone()
        };
        let version = self.version(&conn, &version_id)?;
        let normalized_chars = String::from_utf8(self.blob_bytes(&version.normalized_hash)?)
            .map_err(|error| CoreError::store(error.to_string()))?
            .chars()
            .count();
        Ok(CaptureOutcome {
            item,
            version_id,
            ordinal: version.ordinal,
            duplicate: true,
            normalized_hash: version.normalized_hash,
            normalized_chars,
            invalidations: vec!["items".to_owned(), format!("reader:{item_id}")],
        })
    }

    pub(crate) fn store_document(
        &self,
        canonical: &Canonical,
        original_bytes: &[u8],
        document: &Document,
        force_new_version: bool,
    ) -> Result<CaptureOutcome> {
        let original = self.put_blob(original_bytes, document.source_kind.media_type())?;
        if !force_new_version {
            if let Some(item_id) = self.find_hash_item(&original.hash)? {
                return self.duplicate_outcome(&item_id);
            }
        }
        let normalized = self.put_blob(document.text.as_bytes(), "text/plain")?;
        let now = now_ms();
        let mut conn = self.connect()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if !force_new_version {
            if let Some(item_id) = find_url_item_tx(&tx, canonical)? {
                drop(tx);
                return self.duplicate_outcome(&item_id);
            }
            if let Some(item_id) = find_hash_item_tx(&tx, &original.hash)? {
                drop(tx);
                return self.duplicate_outcome(&item_id);
            }
        }

        let existing_item = if canonical.url.is_empty() {
            None
        } else {
            find_url_item_tx(&tx, canonical)?
        };
        let item_id = match existing_item {
            Some(ref id) => ContentId::parse(id)?,
            None => ContentId::new()?,
        };
        if existing_item.is_none() {
            tx.execute(
                "INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?1, 'content_item', ?2)",
                params![item_id.as_str(), now],
            )?;
            tx.execute(
                "INSERT INTO content_items(
                    content_id, content_type, title, author, source, canonical_url,
                    current_version_id, reading_state, completion_kind, progress_bps,
                    acquired_at_ms, last_opened_at_ms, completed_at_ms, archived_at_ms,
                    triaged_at_ms, shortlisted_at_ms, planned_for_ms, updated_at_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, '', 'unread', '', 0,
                           ?7, NULL, NULL, NULL, NULL, NULL, NULL, ?7)",
                params![
                    item_id.as_str(),
                    document.content_type,
                    document.title,
                    document.author,
                    document.source,
                    canonical.url,
                    now,
                ],
            )?;
        }

        let ordinal = tx.query_row(
            "SELECT COALESCE(MAX(ordinal), 0) + 1 FROM content_versions WHERE content_id = ?1",
            params![item_id.as_str()],
            |row| row.get::<_, i64>(0),
        )?;
        let version_id = VersionId::new()?;
        tx.execute(
            "INSERT INTO content_versions(
                version_id, content_id, ordinal, extraction_state,
                original_hash, original_size, original_media_type,
                normalized_hash, normalized_size, normalized_media_type,
                parser, sanitizer, retrieval, failure_code, failure_message,
                created_at_ms, finalized_at_ms
             ) VALUES (?1, ?2, ?3, 'succeeded', ?4, ?5, ?6, ?7, ?8, 'text/plain',
                       ?9, ?10, ?11, '', '', ?12, ?12)",
            params![
                version_id.as_str(),
                item_id.as_str(),
                ordinal,
                original.hash,
                original.size,
                original.media_type,
                normalized.hash,
                normalized.size,
                document.parser,
                document.sanitizer,
                document.retrieval,
                now,
            ],
        )?;
        let mut aliases = canonical.aliases.clone();
        aliases.push(canonical.url.clone());
        aliases.sort();
        aliases.dedup();
        for alias in aliases.into_iter().filter(|alias| !alias.is_empty()) {
            tx.execute(
                "INSERT INTO content_version_aliases(version_id, alias) VALUES (?1, ?2)",
                params![version_id.as_str(), alias],
            )?;
        }

        let mut offset = 0_usize;
        for (index, paragraph) in document.paragraphs.iter().enumerate() {
            let block_id = BlockId::new()?;
            let length = paragraph.text.chars().count();
            let end = offset + length;
            let prefix = match document.source_kind {
                SourceKind::Html => "html",
                SourceKind::Pdf => "pdf",
            };
            tx.execute(
                "INSERT INTO text_blocks(
                    block_id, version_id, content_id, block_index, start_char, end_char,
                    page, anchor, kind
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    block_id.as_str(),
                    version_id.as_str(),
                    item_id.as_str(),
                    index as i64,
                    offset as i64,
                    end as i64,
                    paragraph.page,
                    block_anchor_for_capture(prefix, index, &paragraph.text),
                    paragraph.kind.as_str(),
                ],
            )?;
            tx.execute(
                "INSERT INTO search_chunks(text, block_id, version_id, content_id, ordinal)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    paragraph.text,
                    block_id.as_str(),
                    version_id.as_str(),
                    item_id.as_str(),
                    index as i64
                ],
            )?;
            offset = end + 2;
        }
        tx.execute(
            "UPDATE content_items SET current_version_id = ?1, title = ?2, author = ?3,
                    source = ?4, updated_at_ms = ?5 WHERE content_id = ?6",
            params![
                version_id.as_str(),
                document.title,
                document.author,
                document.source,
                now,
                item_id.as_str(),
            ],
        )?;
        tx.commit()?;

        let conn = self.connect()?;
        let item = self.item(&conn, item_id.as_str())?;
        Ok(CaptureOutcome {
            item,
            version_id: version_id.to_string(),
            ordinal,
            duplicate: false,
            normalized_hash: normalized.hash,
            normalized_chars: document.text.chars().count(),
            invalidations: vec!["items".to_owned(), format!("reader:{item_id}")],
        })
    }
}

fn find_url_item_tx(conn: &Connection, canonical: &Canonical) -> Result<Option<String>> {
    if !canonical.url.is_empty() {
        if let Some(id) = conn
            .query_row(
                "SELECT content_id FROM content_items WHERE canonical_url = ?1 LIMIT 1",
                params![canonical.url],
                |row| row.get::<_, String>(0),
            )
            .optional()?
        {
            return Ok(Some(id));
        }
    }
    for alias in &canonical.aliases {
        if let Some(id) = conn
            .query_row(
                "SELECT v.content_id FROM content_version_aliases a
             JOIN content_versions v ON v.version_id = a.version_id
             WHERE a.alias = ?1 ORDER BY v.ordinal DESC LIMIT 1",
                params![alias],
                |row| row.get::<_, String>(0),
            )
            .optional()?
        {
            return Ok(Some(id));
        }
    }
    Ok(None)
}

fn find_hash_item_tx(conn: &Connection, hash: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT content_id FROM content_versions WHERE original_hash = ?1
         ORDER BY ordinal DESC LIMIT 1",
            params![hash],
            |row| row.get::<_, String>(0),
        )
        .optional()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{BlockKind, Paragraph};
    use crate::schema::MIGRATIONS;
    use crate::store::sha256_file;

    fn document() -> Document {
        let paragraphs = vec![
            Paragraph { text: "First paragraph with enough generated words to form a realistic article body and pass the ordinary extraction quality threshold without using licensed fixture text.".to_owned(), page: None, kind: BlockKind::Paragraph },
            Paragraph { text: "Second paragraph with additional original content, more words, and a deterministic citation target for the storage tests.".to_owned(), page: None, kind: BlockKind::Paragraph },
        ];
        let text = paragraphs
            .iter()
            .map(|p| p.text.clone())
            .collect::<Vec<_>>()
            .join("\n\n");
        Document {
            source_kind: SourceKind::Html,
            content_type: "blog".to_owned(),
            title: "Fixture".to_owned(),
            author: "Author".to_owned(),
            source: "example.com".to_owned(),
            parser: "fixture".to_owned(),
            sanitizer: "fixture".to_owned(),
            retrieval: "{}".to_owned(),
            text,
            paragraphs,
        }
    }

    fn canonical() -> Canonical {
        Canonical {
            url: "https://example.com/fixture".to_owned(),
            fetch_url: "https://example.com/fixture".to_owned(),
            aliases: vec!["https://example.com/fixture".to_owned()],
            content_type: "blog".to_owned(),
            source: "example.com".to_owned(),
        }
    }

    #[test]
    fn duplicate_capture_is_idempotent_and_retry_creates_a_version() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path()).unwrap();
        store.open().unwrap();
        let first = store
            .store_document(&canonical(), b"original", &document(), false)
            .unwrap();
        let duplicate = store
            .store_document(&canonical(), b"original", &document(), false)
            .unwrap();
        assert!(duplicate.duplicate);
        assert_eq!(duplicate.item.id, first.item.id);
        let conn = store.connect().unwrap();
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM content_items", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM content_versions", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        drop(conn);
        let retry = store
            .store_document(&canonical(), b"original", &document(), true)
            .unwrap();
        assert_eq!(retry.ordinal, 2);
        assert!(!retry.duplicate);
        let snapshot = store.reader_snapshot(&retry.item.id).unwrap();
        assert_eq!(snapshot.ordinal, 2);
        assert_eq!(snapshot.version_id, retry.version_id);
    }

    #[test]
    fn open_is_idempotent_and_rejects_a_newer_schema() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path()).unwrap();
        let first = store.open().unwrap();
        let second = store.open().unwrap();
        assert_eq!(first.schema_version, 5);
        assert_eq!(second, first);
        let conn = store.connect().unwrap();
        conn.execute(
            "INSERT INTO schema_migrations(version, applied_at_ms) VALUES (6, 1)",
            [],
        )
        .unwrap();
        drop(conn);
        assert_eq!(store.open().unwrap_err().code, "newer_schema");
    }

    #[test]
    fn failed_migration_restores_the_original_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path()).unwrap();
        let conn = store.connect().unwrap();
        conn.execute_batch("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at_ms INTEGER NOT NULL)").unwrap();
        for migration in MIGRATIONS.iter().filter(|migration| migration.version <= 2) {
            for statement in migration.statements {
                conn.execute_batch(statement).unwrap();
            }
            conn.execute(
                "INSERT INTO schema_migrations(version, applied_at_ms) VALUES (?1, 1)",
                params![migration.version],
            )
            .unwrap();
        }
        drop(conn);
        let before = sha256_file(&store.db_path()).unwrap();
        let error = store.open_with_fault(Some(4)).unwrap_err();
        assert_eq!(error.code, "migration_fault");
        let after = sha256_file(&store.db_path()).unwrap();
        assert_eq!(after, before);
        let report = store.open().unwrap();
        assert_eq!(report.schema_version, 5);
    }
}
