use std::fmt;

pub type Result<T> = std::result::Result<T, CoreError>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CoreError {
    pub code: &'static str,
    pub message: String,
}

impl CoreError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid", message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new("conflict", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new("not_found", message)
    }

    pub fn store(message: impl Into<String>) -> Self {
        Self::new("store", message)
    }
}

impl fmt::Display for CoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for CoreError {}

impl From<CoreError> for String {
    fn from(value: CoreError) -> Self {
        value.to_string()
    }
}

impl From<rusqlite::Error> for CoreError {
    fn from(value: rusqlite::Error) -> Self {
        Self::store(value.to_string())
    }
}

impl From<std::io::Error> for CoreError {
    fn from(value: std::io::Error) -> Self {
        Self::store(value.to_string())
    }
}

macro_rules! branded_id {
    ($name:ident, $prefix:literal) => {
        #[derive(Debug, Clone, PartialEq, Eq, Hash)]
        pub struct $name(pub String);

        #[allow(dead_code)]
        impl $name {
            pub fn parse(value: impl Into<String>) -> Result<Self> {
                let value = value.into();
                if !value.starts_with($prefix) || value.len() <= $prefix.len() {
                    return Err(CoreError::invalid(format!(
                        "{} must start with {}",
                        stringify!($name),
                        $prefix
                    )));
                }
                Ok(Self(value))
            }

            pub fn new() -> Result<Self> {
                new_id($prefix).map(Self)
            }

            pub fn as_str(&self) -> &str {
                &self.0
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(&self.0)
            }
        }
    };
}

branded_id!(ContentId, "ci_");
branded_id!(VersionId, "cv_");
branded_id!(BlockId, "tb_");
branded_id!(ResourceId, "rs_");
branded_id!(TaskId, "tk_");
branded_id!(EventId, "ev_");
branded_id!(NoteId, "nt_");

pub fn new_id(prefix: &str) -> Result<String> {
    const ALPHABET: &[u8] = b"0123456789abcdefghjkmnpqrstvwxyz";
    let mut bytes = [0_u8; 26];
    getrandom::getrandom(&mut bytes)
        .map_err(|error| CoreError::store(format!("generate id: {error}")))?;
    let id = bytes
        .iter()
        .map(|byte| ALPHABET[usize::from(*byte) % ALPHABET.len()] as char)
        .collect::<String>();
    Ok(format!("{prefix}{id}"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RuneRange {
    pub start: usize,
    pub end: usize,
}

impl RuneRange {
    pub fn new(start: usize, end: usize) -> Result<Self> {
        if end <= start {
            return Err(CoreError::invalid("range end must be after its start"));
        }
        Ok(Self { start, end })
    }

    pub fn slice(self, text: &str) -> Result<String> {
        let count = text.chars().count();
        if self.end > count {
            return Err(CoreError::invalid(format!(
                "range {}..{} is outside text length {count}",
                self.start, self.end
            )));
        }
        Ok(text
            .chars()
            .skip(self.start)
            .take(self.end - self.start)
            .collect())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceKind {
    Html,
    Pdf,
}

impl SourceKind {
    pub fn media_type(self) -> &'static str {
        match self {
            Self::Html => "text/html",
            Self::Pdf => "application/pdf",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BlockKind {
    Paragraph,
    Heading,
    Quote,
    Code,
    ListItem,
}

impl BlockKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Paragraph => "paragraph",
            Self::Heading => "heading",
            Self::Quote => "quote",
            Self::Code => "code",
            Self::ListItem => "list_item",
        }
    }

    pub fn parse(value: &str) -> Result<Self> {
        match value {
            "paragraph" => Ok(Self::Paragraph),
            "heading" => Ok(Self::Heading),
            "quote" => Ok(Self::Quote),
            "code" => Ok(Self::Code),
            "list_item" => Ok(Self::ListItem),
            other => Err(CoreError::store(format!("unknown block kind {other:?}"))),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Note {
    pub id: String,
    pub resource_id: String,
    pub content_id: String,
    pub title: String,
    pub markdown: String,
    pub revision: i64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NoteLink {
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

#[derive(Debug, Clone, PartialEq)]
pub struct NotesSnapshot {
    pub notes: Vec<Note>,
    pub links: Vec<NoteLink>,
    pub has_more_notes: bool,
    pub has_more_links: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SaveNoteInput {
    pub note_id: Option<String>,
    pub content_id: String,
    pub title: String,
    pub markdown: String,
    pub expected_revision: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LinkNoteInput {
    pub note_id: String,
    pub selection: SelectionInput,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ItemSummary {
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

#[derive(Debug, Clone, PartialEq)]
pub struct TextBlock {
    pub id: String,
    pub version_id: String,
    pub ordinal: i64,
    pub kind: BlockKind,
    pub text: String,
    pub start_rune: usize,
    pub end_rune: usize,
    pub page: Option<i64>,
    pub anchor: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CitationAnchor {
    pub version_id: String,
    pub block_id: String,
    pub start_rune: usize,
    pub end_rune: usize,
    pub quote: String,
    pub page: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ReaderSnapshot {
    pub item: ItemSummary,
    pub version_id: String,
    pub ordinal: i64,
    pub normalized_hash: String,
    pub blocks: Vec<TextBlock>,
    pub passages: Vec<CitationAnchor>,
    pub agent_citations: Vec<CitationAnchor>,
    pub has_more_blocks: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CaptureOutcome {
    pub item: ItemSummary,
    pub version_id: String,
    pub ordinal: i64,
    pub duplicate: bool,
    pub normalized_hash: String,
    pub normalized_chars: usize,
    pub invalidations: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SelectionInput {
    pub item_id: String,
    pub version_id: String,
    pub block_id: String,
    pub start_rune: usize,
    pub end_rune: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct AgentCitationInput {
    pub selection: SelectionInput,
    pub claim_text: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SelectionOutcome {
    pub resource_id: String,
    pub anchor: CitationAnchor,
    pub revision: i64,
    pub invalidations: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct OpenReport {
    pub data_dir: String,
    pub schema_version: i64,
    pub integrity: String,
    pub foreign_keys_clean: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Paragraph {
    pub text: String,
    pub page: Option<i64>,
    pub kind: BlockKind,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Document {
    pub source_kind: SourceKind,
    pub content_type: String,
    pub title: String,
    pub author: String,
    pub source: String,
    pub parser: String,
    pub sanitizer: String,
    pub retrieval: String,
    pub text: String,
    pub paragraphs: Vec<Paragraph>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BlobRef {
    pub hash: String,
    pub size: i64,
    pub media_type: String,
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn rfc3339(now_ms: i64) -> Result<String> {
    chrono::DateTime::from_timestamp_millis(now_ms)
        .map(|time| time.to_rfc3339())
        .ok_or_else(|| CoreError::invalid(format!("timestamp {now_ms} is out of range")))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadingAction {
    Open,
    Progress,
    Finish,
    Reopen,
    Archive,
    Shortlist,
    Plan,
    Triage,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ReadingCommandInput {
    pub item_id: String,
    pub action: ReadingAction,
    pub progress_bps: Option<i64>,
    pub completion_kind: Option<String>,
    pub planned_for_ms: Option<i64>,
    pub archived: Option<bool>,
    pub shortlisted: Option<bool>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TodayEntry {
    pub item: ItemSummary,
    pub source: String,
    pub reason: String,
    pub recommendation_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TodaySnapshot {
    pub entries: Vec<TodayEntry>,
    pub hidden: Vec<TodayEntry>,
    pub recommendations: Vec<TodayEntry>,
    pub total_minutes: i64,
    pub stale_days: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TimelineDay {
    pub day_ms: i64,
    pub saved: i64,
    pub remaining: i64,
    pub entries: Vec<ItemSummary>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TimelineWeek {
    pub start_ms: i64,
    pub saved: i64,
    pub remaining: i64,
    pub days: Vec<TimelineDay>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CompletionEntry {
    pub item: ItemSummary,
    pub completion: String,
    pub at_ms: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TimelineSnapshot {
    pub mode: String,
    pub from_ms: i64,
    pub to_ms: i64,
    pub weeks: Vec<TimelineWeek>,
    pub history: Vec<CompletionEntry>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct InsightWeek {
    pub start_ms: i64,
    pub saved: i64,
    pub read: i64,
    pub skimmed: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct InsightsSnapshot {
    pub now_ms: i64,
    pub weeks: Vec<InsightWeek>,
    pub ages: Vec<i64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rune_ranges_use_unicode_scalar_values() {
        let text = "A🙂中文Z";
        let range = RuneRange::new(1, 4).unwrap();
        assert_eq!(range.slice(text).unwrap(), "🙂中文");
        assert!(RuneRange::new(0, 6).unwrap().slice(text).is_err());
        assert!(RuneRange::new(2, 2).is_err());
    }

    #[test]
    fn ids_keep_legacy_prefixes_and_shape() {
        let id = ContentId::new().unwrap();
        assert_eq!(id.as_str().len(), 29);
        assert!(id.as_str().starts_with("ci_"));
        assert!(ContentId::parse(id.as_str()).is_ok());
        assert!(ContentId::parse("wrong").is_err());
    }
}
