use nsh_core::prelude::*;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

use crate::domain::{self, AgentCitationInput, SelectionInput};
use crate::store::Store;

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct OpenReportDto {
    pub data_dir: String,
    pub schema_version: i64,
    pub integrity: String,
    pub foreign_keys_clean: bool,
}

impl From<domain::OpenReport> for OpenReportDto {
    fn from(value: domain::OpenReport) -> Self {
        Self {
            data_dir: value.data_dir,
            schema_version: value.schema_version,
            integrity: value.integrity,
            foreign_keys_clean: value.foreign_keys_clean,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ItemSummaryDto {
    pub id: String,
    pub title: String,
    pub canonical_url: String,
    pub content_type: String,
    pub current_version_id: String,
    pub updated_at_ms: i64,
}

impl From<domain::ItemSummary> for ItemSummaryDto {
    fn from(value: domain::ItemSummary) -> Self {
        Self {
            id: value.id,
            title: value.title,
            canonical_url: value.canonical_url,
            content_type: value.content_type,
            current_version_id: value.current_version_id,
            updated_at_ms: value.updated_at_ms,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CaptureOutcomeDto {
    pub item: ItemSummaryDto,
    pub version_id: String,
    pub ordinal: i64,
    pub duplicate: bool,
    pub normalized_hash: String,
    pub normalized_chars: u32,
    pub invalidations: Vec<String>,
}

impl From<domain::CaptureOutcome> for CaptureOutcomeDto {
    fn from(value: domain::CaptureOutcome) -> Self {
        Self {
            item: value.item.into(),
            version_id: value.version_id,
            ordinal: value.ordinal,
            duplicate: value.duplicate,
            normalized_hash: value.normalized_hash,
            normalized_chars: value.normalized_chars as u32,
            invalidations: value.invalidations,
        }
    }
}

#[derive(Debug, Clone, PartialEq, PropEnum)]
pub enum BlockKindDto {
    Paragraph,
    Heading,
    Quote,
    Code,
    #[prop(rename = "list_item")]
    ListItem,
}

impl From<domain::BlockKind> for BlockKindDto {
    fn from(value: domain::BlockKind) -> Self {
        match value {
            domain::BlockKind::Paragraph => Self::Paragraph,
            domain::BlockKind::Heading => Self::Heading,
            domain::BlockKind::Quote => Self::Quote,
            domain::BlockKind::Code => Self::Code,
            domain::BlockKind::ListItem => Self::ListItem,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct TextBlockDto {
    pub id: String,
    pub version_id: String,
    pub ordinal: i64,
    pub kind: BlockKindDto,
    pub text: String,
    pub start_rune: u32,
    pub end_rune: u32,
    pub page: Option<i64>,
    pub anchor: String,
}

impl From<domain::TextBlock> for TextBlockDto {
    fn from(value: domain::TextBlock) -> Self {
        Self {
            id: value.id,
            version_id: value.version_id,
            ordinal: value.ordinal,
            kind: value.kind.into(),
            text: value.text,
            start_rune: value.start_rune as u32,
            end_rune: value.end_rune as u32,
            page: value.page,
            anchor: value.anchor,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CitationAnchorDto {
    pub version_id: String,
    pub block_id: String,
    pub start_rune: u32,
    pub end_rune: u32,
    pub quote: String,
    pub page: Option<i64>,
}

impl From<domain::CitationAnchor> for CitationAnchorDto {
    fn from(value: domain::CitationAnchor) -> Self {
        Self {
            version_id: value.version_id,
            block_id: value.block_id,
            start_rune: value.start_rune as u32,
            end_rune: value.end_rune as u32,
            quote: value.quote,
            page: value.page,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ReaderSnapshotDto {
    pub item: ItemSummaryDto,
    pub version_id: String,
    pub ordinal: i64,
    pub normalized_hash: String,
    pub blocks: Vec<TextBlockDto>,
    pub passages: Vec<CitationAnchorDto>,
    pub agent_citations: Vec<CitationAnchorDto>,
    pub has_more_blocks: bool,
}

impl From<domain::ReaderSnapshot> for ReaderSnapshotDto {
    fn from(value: domain::ReaderSnapshot) -> Self {
        Self {
            item: value.item.into(),
            version_id: value.version_id,
            ordinal: value.ordinal,
            normalized_hash: value.normalized_hash,
            blocks: value.blocks.into_iter().map(Into::into).collect(),
            passages: value.passages.into_iter().map(Into::into).collect(),
            agent_citations: value.agent_citations.into_iter().map(Into::into).collect(),
            has_more_blocks: value.has_more_blocks,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct SelectionInputDto {
    pub item_id: String,
    pub version_id: String,
    pub block_id: String,
    pub start_rune: u32,
    pub end_rune: u32,
}

impl From<SelectionInputDto> for SelectionInput {
    fn from(value: SelectionInputDto) -> Self {
        Self {
            item_id: value.item_id,
            version_id: value.version_id,
            block_id: value.block_id,
            start_rune: value.start_rune as usize,
            end_rune: value.end_rune as usize,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AgentCitationInputDto {
    pub item_id: String,
    pub version_id: String,
    pub block_id: String,
    pub start_rune: u32,
    pub end_rune: u32,
    pub claim_text: String,
}

impl From<AgentCitationInputDto> for AgentCitationInput {
    fn from(value: AgentCitationInputDto) -> Self {
        Self {
            selection: SelectionInput {
                item_id: value.item_id,
                version_id: value.version_id,
                block_id: value.block_id,
                start_rune: value.start_rune as usize,
                end_rune: value.end_rune as usize,
            },
            claim_text: value.claim_text,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct SelectionOutcomeDto {
    pub resource_id: String,
    pub anchor: CitationAnchorDto,
    pub revision: i64,
    pub invalidations: Vec<String>,
}

impl From<domain::SelectionOutcome> for SelectionOutcomeDto {
    fn from(value: domain::SelectionOutcome) -> Self {
        Self {
            resource_id: value.resource_id,
            anchor: value.anchor.into(),
            revision: value.revision,
            invalidations: value.invalidations,
        }
    }
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

static DATA_DIR: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();

fn data_dir_slot() -> &'static RwLock<Option<PathBuf>> {
    DATA_DIR.get_or_init(|| RwLock::new(None))
}

fn remember_data_dir(path: &Path) {
    if let Ok(mut slot) = data_dir_slot().write() {
        *slot = Some(path.to_path_buf());
    }
}

fn current_store() -> domain::Result<Store> {
    if let Ok(slot) = data_dir_slot().read()
        && let Some(path) = slot.clone()
    {
        return Store::new(path);
    }
    if let Ok(path) = std::env::var("MAX_READER_DATA_DIR") {
        return Store::new(path);
    }
    Err(domain::CoreError::invalid(
        "ReaderCore.open must succeed before other calls",
    ))
}

/// Native storage, capture and citation boundary for the TSX shell.
#[module]
pub struct ReaderCore;

#[module]
impl ReaderCore {
    /// Opens or migrates the isolated Max library and checks its integrity.
    pub async fn open(data_dir: String) -> Result<OpenReportDto, String> {
        let report = blocking(move || Store::new(data_dir).and_then(|store| store.open()))
            .await
            .map_err(message)??;
        remember_data_dir(Path::new(&report.data_dir));
        Ok(report.into())
    }

    /// Captures a canonical URL into an immutable version.
    pub async fn capture_url(raw_url: String) -> Result<CaptureOutcomeDto, String> {
        let outcome = blocking(move || {
            let store = current_store()?;
            store.capture_url(&raw_url)
        })
        .await
        .map_err(message)??;
        Ok(outcome.into())
    }

    /// Captures PDF bytes into an immutable version.
    pub async fn capture_pdf(
        bytes: Vec<u8>,
        file_name: String,
    ) -> Result<CaptureOutcomeDto, String> {
        let outcome = blocking(move || {
            let store = current_store()?;
            store.capture_pdf(&bytes, &file_name)
        })
        .await
        .map_err(message)??;
        Ok(outcome.into())
    }

    /// Lists at most 30 library items.
    pub async fn list_items() -> Result<Vec<ItemSummaryDto>, String> {
        let items = blocking(move || {
            let store = current_store()?;
            store.list_items()
        })
        .await
        .map_err(message)??;
        Ok(items.into_iter().map(Into::into).collect())
    }

    /// Reads a bounded Reader snapshot for one item.
    pub async fn reader_snapshot(item_id: String) -> Result<ReaderSnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.reader_snapshot(&item_id)
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }

    /// Saves one selection after validating its immutable rune range.
    pub async fn save_selection(input: SelectionInputDto) -> Result<SelectionOutcomeDto, String> {
        let outcome = blocking(move || {
            let store = current_store()?;
            store.save_selection(&input.into())
        })
        .await
        .map_err(message)??;
        Ok(outcome.into())
    }

    /// Saves one persisted Agent citation after validating its range.
    pub async fn save_agent_citation(
        input: AgentCitationInputDto,
    ) -> Result<SelectionOutcomeDto, String> {
        let outcome = blocking(move || {
            let store = current_store()?;
            store.save_agent_citation(&input.into())
        })
        .await
        .map_err(message)??;
        Ok(outcome.into())
    }

    /// Re-extracts an item into ordinal+1 without mutating a terminal version.
    pub async fn retry_version(item_id: String) -> Result<CaptureOutcomeDto, String> {
        let outcome = blocking(move || {
            let store = current_store()?;
            store.retry_version(&item_id)
        })
        .await
        .map_err(message)??;
        Ok(outcome.into())
    }
}
