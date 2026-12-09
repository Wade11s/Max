mod capture;
mod notes;
mod projections;
mod reading;
mod selection;

use std::path::{Component, Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};

use crate::domain::{
    BlobRef, CitationAnchor, CoreError, ItemSummary, OpenReport, ReaderSnapshot, Result, TextBlock,
    now_ms,
};
use crate::ingest::block_anchor;
use crate::schema::{MIGRATIONS, SCHEMA_VERSION};

#[derive(Debug, Clone)]
pub struct Store {
    data_dir: PathBuf,
}

#[derive(Debug, Clone)]
pub(crate) struct VersionRecord {
    pub id: String,
    pub content_id: String,
    pub ordinal: i64,
    pub state: String,
    pub normalized_hash: String,
}

#[derive(Debug, Clone)]
pub(crate) struct BlockRecord {
    pub version_id: String,
    pub content_id: String,
    pub start_rune: usize,
    pub end_rune: usize,
    pub page: Option<i64>,
}

impl Store {
    pub fn new(data_dir: impl Into<PathBuf>) -> Result<Self> {
        let data_dir = data_dir.into();
        if data_dir.as_os_str().is_empty() || !data_dir.is_absolute() {
            return Err(CoreError::invalid(
                "data directory must be an absolute path",
            ));
        }
        if data_dir
            .components()
            .any(|part| matches!(part, Component::ParentDir))
        {
            return Err(CoreError::invalid("data directory may not contain .."));
        }
        Ok(Self { data_dir })
    }

    pub fn db_path(&self) -> PathBuf {
        self.data_dir.join("reader.db")
    }

    pub fn open(&self) -> Result<OpenReport> {
        self.open_with_fault(None)
    }

    pub(crate) fn open_with_fault(&self, fault_version: Option<i64>) -> Result<OpenReport> {
        std::fs::create_dir_all(self.data_dir.join("blobs/tmp"))?;
        let existed = self.db_path().is_file() && std::fs::metadata(self.db_path())?.len() > 0;
        let backup = self
            .data_dir
            .join("blobs/tmp")
            .join(format!("migration-backup-{}.db", std::process::id()));
        if existed {
            std::fs::copy(self.db_path(), &backup)?;
            if sha256_file(&self.db_path())? != sha256_file(&backup)? {
                return Err(CoreError::store("migration backup verification failed"));
            }
        }
        let result = (|| {
            let mut conn = self.connect()?;
            self.migrate(&mut conn, fault_version)?;
            let (integrity, clean) = self.check_integrity(&conn)?;
            Ok::<_, CoreError>((integrity, clean))
        })();
        match result {
            Ok((integrity, foreign_keys_clean)) => {
                if backup.exists() {
                    std::fs::remove_file(backup)?;
                }
                Ok(OpenReport {
                    data_dir: self.data_dir.to_string_lossy().into_owned(),
                    schema_version: SCHEMA_VERSION,
                    integrity,
                    foreign_keys_clean,
                })
            }
            Err(error) => {
                if existed {
                    std::fs::copy(&backup, self.db_path())?;
                } else if self.db_path().exists() {
                    std::fs::remove_file(self.db_path())?;
                }
                Err(error)
            }
        }
    }

    pub(crate) fn connect(&self) -> Result<Connection> {
        let conn = Connection::open(self.db_path())?;
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")?;
        Ok(conn)
    }

    fn migrate(&self, conn: &mut Connection, fault_version: Option<i64>) -> Result<()> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                applied_at_ms INTEGER NOT NULL
            )",
        )?;
        let applied = conn.query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |row| row.get::<_, i64>(0),
        )?;
        if applied > SCHEMA_VERSION {
            return Err(CoreError::new(
                "newer_schema",
                format!("database schema {applied} is newer than {SCHEMA_VERSION}"),
            ));
        }
        for migration in MIGRATIONS {
            if migration.version <= applied {
                continue;
            }
            if fault_version == Some(migration.version) {
                return Err(CoreError::new(
                    "migration_fault",
                    format!("forced migration failure at {}", migration.version),
                ));
            }
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            for statement in migration.statements {
                tx.execute_batch(statement)?;
            }
            tx.execute(
                "INSERT INTO schema_migrations(version, applied_at_ms) VALUES (?1, ?2)",
                params![migration.version, now_ms()],
            )?;
            tx.commit()?;
        }
        Ok(())
    }

    fn check_integrity(&self, conn: &Connection) -> Result<(String, bool)> {
        let integrity =
            conn.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))?;
        if integrity != "ok" {
            return Err(CoreError::store(format!(
                "SQLite integrity_check: {integrity}"
            )));
        }
        let violations =
            conn.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get::<_, i64>(0)
            })?;
        if violations != 0 {
            return Err(CoreError::store(format!(
                "foreign_key_check has {violations} violations"
            )));
        }
        Ok((integrity, true))
    }

    pub fn put_blob(&self, bytes: &[u8], media_type: &str) -> Result<BlobRef> {
        let hash = format!("{:x}", Sha256::digest(bytes));
        let relative = Path::new("blobs/sha256").join(&hash[..2]).join(&hash[2..]);
        let path = self.data_dir.join(relative);
        std::fs::create_dir_all(path.parent().expect("blob parent"))?;
        if !path.exists() {
            let temporary = self.data_dir.join("blobs/tmp").join(format!(
                "{}-{}",
                std::process::id(),
                &hash[..12]
            ));
            std::fs::write(&temporary, bytes)?;
            if temporary.exists() {
                if path.exists() {
                    std::fs::remove_file(temporary)?;
                } else {
                    std::fs::rename(temporary, &path)?;
                }
            }
        }
        if sha256_file(&path)? != hash {
            return Err(CoreError::store("blob hash verification failed"));
        }
        Ok(BlobRef {
            hash,
            size: bytes.len() as i64,
            media_type: media_type.to_owned(),
        })
    }

    pub fn blob_bytes(&self, hash: &str) -> Result<Vec<u8>> {
        if hash.len() != 64 || !hash.chars().all(|character| character.is_ascii_hexdigit()) {
            return Err(CoreError::invalid("invalid blob hash"));
        }
        let path = self
            .data_dir
            .join("blobs/sha256")
            .join(&hash[..2])
            .join(&hash[2..]);
        Ok(std::fs::read(path)?)
    }

    pub fn list_items(&self) -> Result<Vec<ItemSummary>> {
        let conn = self.connect()?;
        let mut statement = conn.prepare(
            "SELECT content_id, title, canonical_url, content_type, current_version_id, updated_at_ms,
                    reading_state, completion_kind, progress_bps, acquired_at_ms,
                    last_opened_at_ms, completed_at_ms, archived_at_ms, shortlisted_at_ms,
                    triaged_at_ms, planned_for_ms,
                    COALESCE((SELECT normalized_size FROM content_versions
                              WHERE version_id = content_items.current_version_id), 0)
             FROM content_items ORDER BY acquired_at_ms DESC, content_id DESC LIMIT 30",
        )?;
        let rows = statement.query_map([], item_summary_row)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(Into::into)
    }

    pub(crate) fn item(&self, conn: &Connection, item_id: &str) -> Result<ItemSummary> {
        conn.query_row(
            "SELECT content_id, title, canonical_url, content_type, current_version_id, updated_at_ms,
                    reading_state, completion_kind, progress_bps, acquired_at_ms,
                    last_opened_at_ms, completed_at_ms, archived_at_ms, shortlisted_at_ms,
                    triaged_at_ms, planned_for_ms,
                    COALESCE((SELECT normalized_size FROM content_versions
                              WHERE version_id = content_items.current_version_id), 0)
             FROM content_items WHERE content_id = ?1",
            params![item_id],
            item_summary_row,
        ).map_err(|error| match error {
            rusqlite::Error::QueryReturnedNoRows => CoreError::not_found(format!("content item {item_id}")),
            other => other.into(),
        })
    }

    pub(crate) fn version(&self, conn: &Connection, version_id: &str) -> Result<VersionRecord> {
        conn.query_row(
            "SELECT version_id, content_id, ordinal, extraction_state, normalized_hash
             FROM content_versions WHERE version_id = ?1",
            params![version_id],
            |row| {
                Ok(VersionRecord {
                    id: row.get(0)?,
                    content_id: row.get(1)?,
                    ordinal: row.get(2)?,
                    state: row.get(3)?,
                    normalized_hash: row.get(4)?,
                })
            },
        )
        .map_err(|error| match error {
            rusqlite::Error::QueryReturnedNoRows => {
                CoreError::not_found(format!("version {version_id}"))
            }
            other => other.into(),
        })
    }

    pub(crate) fn block(&self, conn: &Connection, block_id: &str) -> Result<BlockRecord> {
        conn.query_row(
            "SELECT version_id, content_id, start_char, end_char, page
             FROM text_blocks WHERE block_id = ?1",
            params![block_id],
            |row| {
                Ok(BlockRecord {
                    version_id: row.get(0)?,
                    content_id: row.get(1)?,
                    start_rune: row.get::<_, i64>(2)? as usize,
                    end_rune: row.get::<_, i64>(3)? as usize,
                    page: row.get(4)?,
                })
            },
        )
        .map_err(|error| match error {
            rusqlite::Error::QueryReturnedNoRows => {
                CoreError::not_found(format!("block {block_id}"))
            }
            other => other.into(),
        })
    }

    pub fn reader_snapshot(&self, item_id: &str) -> Result<ReaderSnapshot> {
        let conn = self.connect()?;
        let item = self.item(&conn, item_id)?;
        let version_id = if item.current_version_id.is_empty() {
            conn.query_row(
                "SELECT version_id FROM content_versions
                 WHERE content_id = ?1 AND extraction_state = 'succeeded'
                 ORDER BY ordinal DESC, version_id DESC LIMIT 1",
                params![item_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| CoreError::not_found("no successful version"))?
        } else {
            item.current_version_id.clone()
        };
        let version = self.version(&conn, &version_id)?;
        let normalized = String::from_utf8(self.blob_bytes(&version.normalized_hash)?)
            .map_err(|error| CoreError::store(format!("normalized blob is not UTF-8: {error}")))?;
        let mut statement = conn.prepare(
            "SELECT block_id, version_id, block_index, start_char, end_char, page, anchor, kind
             FROM text_blocks WHERE version_id = ?1 ORDER BY block_index ASC, block_id ASC LIMIT 121",
        )?;
        let rows = statement.query_map(params![version_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)? as usize,
                row.get::<_, i64>(4)? as usize,
                row.get::<_, Option<i64>>(5)?,
                row.get::<_, String>(6)?,
                row.get::<_, String>(7)?,
            ))
        })?;
        let mut blocks = Vec::new();
        for row in rows {
            let (id, version_id, ordinal, start_rune, end_rune, page, anchor, kind) = row?;
            let text = normalized
                .chars()
                .skip(start_rune)
                .take(end_rune - start_rune)
                .collect::<String>();
            if text.is_empty() {
                return Err(CoreError::store(format!("block {id} has an invalid range")));
            }
            blocks.push(TextBlock {
                id,
                version_id,
                ordinal,
                kind: crate::domain::BlockKind::parse(&kind)?,
                text,
                start_rune,
                end_rune,
                page,
                anchor,
            });
        }
        let has_more_blocks = blocks.len() > 120;
        blocks.truncate(120);
        let passages = self.load_anchors(&conn, "passages", item_id)?;
        let agent_citations = self.load_agent_anchors(&conn, item_id)?;
        Ok(ReaderSnapshot {
            item,
            version_id: version.id,
            ordinal: version.ordinal,
            normalized_hash: version.normalized_hash,
            blocks,
            passages,
            agent_citations,
            has_more_blocks,
        })
    }

    fn load_anchors(
        &self,
        conn: &Connection,
        table: &str,
        item_id: &str,
    ) -> Result<Vec<CitationAnchor>> {
        if table != "passages" && table != "highlights" {
            return Err(CoreError::invalid("invalid anchor table"));
        }
        let sql = format!(
            "SELECT version_id, block_id, quote, start_char, end_char, page
             FROM {table} WHERE content_id = ?1 ORDER BY created_at_ms DESC, rowid DESC LIMIT 50"
        );
        let mut statement = conn.prepare(&sql)?;
        let rows = statement.query_map(params![item_id], anchor_row)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(Into::into)
    }

    fn load_agent_anchors(&self, conn: &Connection, item_id: &str) -> Result<Vec<CitationAnchor>> {
        let mut statement = conn.prepare(
            "SELECT c.version_id, c.block_id, c.quote, c.start_char, c.end_char, c.page
             FROM summary_citations c
             JOIN summaries s ON s.summary_resource_id = c.summary_resource_id
             WHERE s.content_id = ?1
             ORDER BY s.created_at_ms DESC, c.claim_ordinal, c.ordinal LIMIT 50",
        )?;
        let rows = statement.query_map(params![item_id], anchor_row)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(Into::into)
    }
}

pub(crate) fn item_summary_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ItemSummary> {
    Ok(ItemSummary {
        id: row.get(0)?,
        title: row.get(1)?,
        canonical_url: row.get(2)?,
        content_type: row.get(3)?,
        current_version_id: row.get(4)?,
        updated_at_ms: row.get(5)?,
        reading_state: row.get(6)?,
        completion_kind: row.get(7)?,
        progress_bps: row.get(8)?,
        acquired_at_ms: row.get(9)?,
        last_opened_at_ms: row.get(10)?,
        completed_at_ms: row.get(11)?,
        archived_at_ms: row.get(12)?,
        shortlisted_at_ms: row.get(13)?,
        triaged_at_ms: row.get(14)?,
        planned_for_ms: row.get(15)?,
        normalized_size: row.get(16)?,
    })
}

fn anchor_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CitationAnchor> {
    Ok(CitationAnchor {
        version_id: row.get(0)?,
        block_id: row.get(1)?,
        quote: row.get(2)?,
        start_rune: row.get::<_, i64>(3)? as usize,
        end_rune: row.get::<_, i64>(4)? as usize,
        page: row.get(5)?,
    })
}

pub(crate) fn sha256_file(path: &Path) -> Result<String> {
    let bytes = std::fs::read(path)?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

pub(crate) fn block_anchor_for_capture(prefix: &str, ordinal: usize, text: &str) -> String {
    block_anchor(prefix, ordinal, text)
}
