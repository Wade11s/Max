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
    pub reading_state: String,
    pub completion_kind: String,
    pub progress_bps: i64,
    pub acquired_at_ms: i64,
    pub last_opened_at_ms: Option<i64>,
    pub completed_at_ms: Option<i64>,
    pub archived_at_ms: Option<i64>,
    pub shortlisted_at_ms: Option<i64>,
    pub triaged_at_ms: Option<i64>,
    pub planned_for_ms: Option<i64>,
    pub normalized_size: i64,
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
            reading_state: value.reading_state,
            completion_kind: value.completion_kind,
            progress_bps: value.progress_bps,
            acquired_at_ms: value.acquired_at_ms,
            last_opened_at_ms: value.last_opened_at_ms,
            completed_at_ms: value.completed_at_ms,
            archived_at_ms: value.archived_at_ms,
            shortlisted_at_ms: value.shortlisted_at_ms,
            triaged_at_ms: value.triaged_at_ms,
            planned_for_ms: value.planned_for_ms,
            normalized_size: value.normalized_size,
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

#[derive(Debug, Clone, Copy, PartialEq, PropEnum)]
pub enum ReadingActionDto {
    Open,
    Progress,
    Finish,
    Reopen,
    Archive,
    Shortlist,
    Plan,
    Triage,
}

impl From<ReadingActionDto> for domain::ReadingAction {
    fn from(value: ReadingActionDto) -> Self {
        match value {
            ReadingActionDto::Open => Self::Open,
            ReadingActionDto::Progress => Self::Progress,
            ReadingActionDto::Finish => Self::Finish,
            ReadingActionDto::Reopen => Self::Reopen,
            ReadingActionDto::Archive => Self::Archive,
            ReadingActionDto::Shortlist => Self::Shortlist,
            ReadingActionDto::Plan => Self::Plan,
            ReadingActionDto::Triage => Self::Triage,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ReadingCommandInputDto {
    pub item_id: String,
    pub action: ReadingActionDto,
    pub progress_bps: Option<i64>,
    pub completion_kind: Option<String>,
    pub planned_for_ms: Option<i64>,
    pub archived: Option<bool>,
    pub shortlisted: Option<bool>,
}

impl From<ReadingCommandInputDto> for domain::ReadingCommandInput {
    fn from(value: ReadingCommandInputDto) -> Self {
        Self {
            item_id: value.item_id,
            action: value.action.into(),
            progress_bps: value.progress_bps,
            completion_kind: value.completion_kind,
            planned_for_ms: value.planned_for_ms,
            archived: value.archived,
            shortlisted: value.shortlisted,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct TodayEntryDto {
    pub item: ItemSummaryDto,
    pub source: String,
    pub reason: String,
    pub recommendation_id: Option<String>,
}

impl From<domain::TodayEntry> for TodayEntryDto {
    fn from(value: domain::TodayEntry) -> Self {
        Self {
            item: value.item.into(),
            source: value.source,
            reason: value.reason,
            recommendation_id: value.recommendation_id,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct TodaySnapshotDto {
    pub entries: Vec<TodayEntryDto>,
    pub hidden: Vec<TodayEntryDto>,
    pub recommendations: Vec<TodayEntryDto>,
    pub total_minutes: i64,
    pub stale_days: i64,
}

impl From<domain::TodaySnapshot> for TodaySnapshotDto {
    fn from(value: domain::TodaySnapshot) -> Self {
        Self {
            entries: value.entries.into_iter().map(Into::into).collect(),
            hidden: value.hidden.into_iter().map(Into::into).collect(),
            recommendations: value.recommendations.into_iter().map(Into::into).collect(),
            total_minutes: value.total_minutes,
            stale_days: value.stale_days,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct TimelineDayDto {
    pub day_ms: i64,
    pub saved: i64,
    pub remaining: i64,
    pub entries: Vec<ItemSummaryDto>,
}

impl From<domain::TimelineDay> for TimelineDayDto {
    fn from(value: domain::TimelineDay) -> Self {
        Self {
            day_ms: value.day_ms,
            saved: value.saved,
            remaining: value.remaining,
            entries: value.entries.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct TimelineWeekDto {
    pub start_ms: i64,
    pub saved: i64,
    pub remaining: i64,
    pub days: Vec<TimelineDayDto>,
}

impl From<domain::TimelineWeek> for TimelineWeekDto {
    fn from(value: domain::TimelineWeek) -> Self {
        Self {
            start_ms: value.start_ms,
            saved: value.saved,
            remaining: value.remaining,
            days: value.days.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CompletionEntryDto {
    pub item: ItemSummaryDto,
    pub completion: String,
    pub at_ms: i64,
}

impl From<domain::CompletionEntry> for CompletionEntryDto {
    fn from(value: domain::CompletionEntry) -> Self {
        Self {
            item: value.item.into(),
            completion: value.completion,
            at_ms: value.at_ms,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct TimelineSnapshotDto {
    pub mode: String,
    pub from_ms: i64,
    pub to_ms: i64,
    pub weeks: Vec<TimelineWeekDto>,
    pub history: Vec<CompletionEntryDto>,
    pub next_cursor: Option<String>,
}

impl From<domain::TimelineSnapshot> for TimelineSnapshotDto {
    fn from(value: domain::TimelineSnapshot) -> Self {
        Self {
            mode: value.mode,
            from_ms: value.from_ms,
            to_ms: value.to_ms,
            weeks: value.weeks.into_iter().map(Into::into).collect(),
            history: value.history.into_iter().map(Into::into).collect(),
            next_cursor: value.next_cursor,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct InsightWeekDto {
    pub start_ms: i64,
    pub saved: i64,
    pub read: i64,
    pub skimmed: i64,
}

impl From<domain::InsightWeek> for InsightWeekDto {
    fn from(value: domain::InsightWeek) -> Self {
        Self {
            start_ms: value.start_ms,
            saved: value.saved,
            read: value.read,
            skimmed: value.skimmed,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct InsightsSnapshotDto {
    pub now_ms: i64,
    pub weeks: Vec<InsightWeekDto>,
    pub ages: Vec<i64>,
}

impl From<domain::InsightsSnapshot> for InsightsSnapshotDto {
    fn from(value: domain::InsightsSnapshot) -> Self {
        Self {
            now_ms: value.now_ms,
            weeks: value.weeks.into_iter().map(Into::into).collect(),
            ages: value.ages,
        }
    }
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

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct NoteDto {
    pub id: String,
    pub resource_id: String,
    pub content_id: String,
    pub title: String,
    pub markdown: String,
    pub revision: i64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

impl From<domain::Note> for NoteDto {
    fn from(value: domain::Note) -> Self {
        Self {
            id: value.id,
            resource_id: value.resource_id,
            content_id: value.content_id,
            title: value.title,
            markdown: value.markdown,
            revision: value.revision,
            created_at_ms: value.created_at_ms,
            updated_at_ms: value.updated_at_ms,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct NoteLinkDto {
    pub note_id: String,
    pub resource_id: String,
    pub kind: String,
    pub content_id: String,
    pub version_id: String,
    pub block_id: String,
    pub quote: String,
    pub start_rune: i64,
    pub end_rune: i64,
    pub page: Option<i64>,
    pub created_at_ms: i64,
}

impl From<domain::NoteLink> for NoteLinkDto {
    fn from(value: domain::NoteLink) -> Self {
        Self {
            note_id: value.note_id,
            resource_id: value.resource_id,
            kind: value.kind,
            content_id: value.content_id,
            version_id: value.version_id,
            block_id: value.block_id,
            quote: value.quote,
            start_rune: value.start_rune,
            end_rune: value.end_rune,
            page: value.page,
            created_at_ms: value.created_at_ms,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct NotesSnapshotDto {
    pub notes: Vec<NoteDto>,
    pub links: Vec<NoteLinkDto>,
    pub has_more_notes: bool,
    pub has_more_links: bool,
}

impl From<domain::NotesSnapshot> for NotesSnapshotDto {
    fn from(value: domain::NotesSnapshot) -> Self {
        Self {
            notes: value.notes.into_iter().map(Into::into).collect(),
            links: value.links.into_iter().map(Into::into).collect(),
            has_more_notes: value.has_more_notes,
            has_more_links: value.has_more_links,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct SaveNoteInputDto {
    pub note_id: Option<String>,
    pub content_id: String,
    pub title: String,
    pub markdown: String,
    pub expected_revision: Option<i64>,
}

impl From<SaveNoteInputDto> for domain::SaveNoteInput {
    fn from(value: SaveNoteInputDto) -> Self {
        Self {
            note_id: value.note_id,
            content_id: value.content_id,
            title: value.title,
            markdown: value.markdown,
            expected_revision: value.expected_revision,
        }
    }
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct LinkNoteInputDto {
    pub note_id: String,
    pub item_id: String,
    pub version_id: String,
    pub block_id: String,
    pub start_rune: u32,
    pub end_rune: u32,
}

impl From<LinkNoteInputDto> for domain::LinkNoteInput {
    fn from(value: LinkNoteInputDto) -> Self {
        Self {
            note_id: value.note_id,
            selection: SelectionInput {
                item_id: value.item_id,
                version_id: value.version_id,
                block_id: value.block_id,
                start_rune: value.start_rune as usize,
                end_rune: value.end_rune as usize,
            },
        }
    }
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

    /// Applies one reading transition and its event in one transaction.
    pub async fn reading_command(
        input: ReadingCommandInputDto,
    ) -> Result<ReaderSnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.reading_command(&input.into())
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }

    /// Reads the current Today queue and agent recommendations.
    pub async fn today_snapshot() -> Result<TodaySnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.today_snapshot()
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }

    /// Moves one visible Today item by one visible slot.
    pub async fn move_today_item(item_id: String, delta: i64) -> Result<TodaySnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.move_today_item(&item_id, delta)
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }

    /// Hides one Today item without changing its stored position.
    pub async fn hide_today_item(item_id: String) -> Result<TodaySnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.hide_today_item(&item_id)
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }

    /// Restores one hidden Today item to its stored position.
    pub async fn unhide_today_item(item_id: String) -> Result<TodaySnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.unhide_today_item(&item_id)
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }

    /// Reads acquisition or completion history in Monday-start weeks.
    pub async fn timeline_snapshot(
        mode: String,
        weeks: i64,
        cursor: Option<String>,
    ) -> Result<TimelineSnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.timeline_snapshot(&mode, weeks, cursor.as_deref().unwrap_or_default())
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }

    /// Reads twelve weekly flow rows and five unread-age buckets.
    pub async fn insights_snapshot() -> Result<InsightsSnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.insights_snapshot()
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }

    /// Saves a new note or an expected-revision edit in one transaction.
    pub async fn save_note(input: SaveNoteInputDto) -> Result<NoteDto, String> {
        let note = blocking(move || {
            let store = current_store()?;
            store.save_note(&input.into())
        })
        .await
        .map_err(message)??;
        Ok(note.into())
    }

    /// Reads bounded notes and source links for one content item.
    pub async fn notes_snapshot(content_id: String) -> Result<NotesSnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.notes_snapshot(&content_id)
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }

    /// Links a note to an existing stored passage selected by exact coordinates.
    pub async fn link_note_to_passage(input: LinkNoteInputDto) -> Result<NotesSnapshotDto, String> {
        let snapshot = blocking(move || {
            let store = current_store()?;
            store.link_note_to_passage(&input.into())
        })
        .await
        .map_err(message)??;
        Ok(snapshot.into())
    }
}
