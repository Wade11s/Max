package domain

import (
	"encoding/hex"
	"strings"
	"time"
	"unicode"
)

type ContentType string

const (
	ContentBlog       ContentType = "blog"
	ContentXPost      ContentType = "x_post"
	ContentTechReport ContentType = "tech_report"
	ContentPaper      ContentType = "paper"
)

func (t ContentType) Valid() bool {
	switch t {
	case ContentBlog, ContentXPost, ContentTechReport, ContentPaper:
		return true
	}
	return false
}

type ExtractionState string

const (
	ExtractionPending   ExtractionState = "pending"
	ExtractionSucceeded ExtractionState = "succeeded"
	ExtractionFailed    ExtractionState = "failed"
)

func (s ExtractionState) Valid() bool {
	return s == ExtractionPending || s == ExtractionSucceeded || s == ExtractionFailed
}

// BlobRef points at a content-addressed file. Hash is lowercase SHA-256 hex.
type BlobRef struct {
	Hash      string
	Size      int64
	MediaType string
}

func (r BlobRef) IsZero() bool { return r.Hash == "" && r.Size == 0 && r.MediaType == "" }

func (r BlobRef) Validate() error {
	if len(r.Hash) != 64 {
		return invalidf("blob hash %q is not SHA-256 hex", r.Hash)
	}
	if _, err := hex.DecodeString(r.Hash); err != nil {
		return invalidf("blob hash %q is not SHA-256 hex", r.Hash)
	}
	if strings.ToLower(r.Hash) != r.Hash {
		return invalidf("blob hash %q must be lowercase", r.Hash)
	}
	if r.Size < 0 {
		return invalidf("blob size %d is negative", r.Size)
	}
	if r.MediaType == "" {
		return invalidf("blob media type is empty")
	}
	return nil
}

type ContentItem struct {
	ID             ContentID
	Type           ContentType
	Title          string
	Author         string
	Source         string
	CanonicalURL   string
	CurrentVersion VersionID
	ReadingState   ReadingState
	Completion     CompletionKind
	ProgressBPS    int
	AcquiredAt     time.Time
	LastOpenedAt   *time.Time
	CompletedAt    *time.Time
	ArchivedAt     *time.Time
	TriagedAt      *time.Time
	ShortlistedAt  *time.Time
	PlannedFor     *time.Time
	UpdatedAt      time.Time
}

func (c ContentItem) Archived() bool    { return c.ArchivedAt != nil }
func (c ContentItem) Triaged() bool     { return c.TriagedAt != nil }
func (c ContentItem) Shortlisted() bool { return c.ShortlistedAt != nil }

func (c ContentItem) Validate() error {
	if c.ID == "" {
		return invalidf("content id is empty")
	}
	if !c.Type.Valid() {
		return invalidf("content type %q", c.Type)
	}
	if !c.ReadingState.Valid() {
		return invalidf("reading state %q", c.ReadingState)
	}
	if c.ProgressBPS < 0 || c.ProgressBPS > 10000 {
		return invalidf("progress %d outside 0..10000 basis points", c.ProgressBPS)
	}
	if c.ReadingState == ReadingFinished {
		if !c.Completion.Valid() {
			return invalidf("finished item has completion kind %q", c.Completion)
		}
		if c.CompletedAt == nil {
			return invalidf("finished item has no completion time")
		}
	} else {
		if c.Completion != "" {
			return invalidf("unfinished item has completion kind %q", c.Completion)
		}
		if c.CompletedAt != nil {
			return invalidf("unfinished item has a completion time")
		}
	}
	if c.AcquiredAt.IsZero() {
		return invalidf("acquisition time is zero")
	}
	if c.UpdatedAt.IsZero() {
		return invalidf("update time is zero")
	}
	return nil
}

// ContentVersion freezes when extraction reaches a terminal state. A changed
// extraction creates another version rather than editing this one.
type ContentVersion struct {
	ID             VersionID
	ContentID      ContentID
	Ordinal        int
	State          ExtractionState
	Original       BlobRef
	Normalized     BlobRef
	Parser         string
	Sanitizer      string
	Retrieval      string
	SourceAliases  []string
	FailureCode    string
	FailureMessage string
	CreatedAt      time.Time
	FinalizedAt    *time.Time
}

func (v ContentVersion) Validate() error {
	if v.ID == "" {
		return invalidf("version id is empty")
	}
	if v.ContentID == "" {
		return invalidf("version content id is empty")
	}
	if v.Ordinal < 1 {
		return invalidf("version ordinal %d", v.Ordinal)
	}
	if !v.State.Valid() {
		return invalidf("extraction state %q", v.State)
	}
	if v.State != ExtractionFailed {
		if err := v.Original.Validate(); err != nil {
			return err
		}
	}
	if v.CreatedAt.IsZero() {
		return invalidf("version creation time is zero")
	}
	switch v.State {
	case ExtractionPending:
		if v.FinalizedAt != nil {
			return invalidf("pending version has a finalization time")
		}
	case ExtractionSucceeded:
		if err := v.Normalized.Validate(); err != nil {
			return err
		}
		if v.FinalizedAt == nil {
			return invalidf("succeeded version has no finalization time")
		}
		if v.FailureCode != "" || v.FailureMessage != "" {
			return invalidf("succeeded version carries failure details")
		}
	case ExtractionFailed:
		if v.FailureCode == "" && v.FailureMessage == "" {
			return invalidf("failed version has no failure detail")
		}
		if v.FinalizedAt == nil {
			return invalidf("failed version has no finalization time")
		}
	}
	return nil
}

func (v *ContentVersion) Finalize(now time.Time) error {
	if v.State != ExtractionPending {
		return statef("version %s is already %s", v.ID, v.State)
	}
	if v.FinalizedAt != nil {
		return invalidf("pending version has a finalization time")
	}
	if now.IsZero() {
		return invalidf("finalization time is zero")
	}
	next := *v
	next.State = ExtractionSucceeded
	next.FinalizedAt = &now
	if err := next.Validate(); err != nil {
		return err
	}
	*v = next
	return nil
}

func (v *ContentVersion) Fail(code, message string, now time.Time) error {
	if v.State != ExtractionPending {
		return statef("version %s is already %s", v.ID, v.State)
	}
	if v.FinalizedAt != nil {
		return invalidf("pending version has a finalization time")
	}
	if code == "" && message == "" {
		return invalidf("failure detail is empty")
	}
	if now.IsZero() {
		return invalidf("failure time is zero")
	}
	next := *v
	next.State = ExtractionFailed
	next.FailureCode = code
	next.FailureMessage = message
	next.FinalizedAt = &now
	if err := next.Validate(); err != nil {
		return err
	}
	*v = next
	return nil
}

// BlockKind is the semantic role of one normalized block. It changes rendering,
// never the stored text or its rune offsets, so citations keep their identity.
type BlockKind string

const (
	BlockParagraph BlockKind = "paragraph"
	BlockHeading   BlockKind = "heading"
	BlockQuote     BlockKind = "quote"
	BlockCode      BlockKind = "code"
	BlockListItem  BlockKind = "list_item"
)

func (k BlockKind) Valid() bool {
	switch k {
	case BlockParagraph, BlockHeading, BlockQuote, BlockCode, BlockListItem:
		return true
	default:
		return false
	}
}

// TextBlock locates a normalized passage in a version. Character offsets are
// rune indexes into the normalized text. Page is zero when extraction has none.
type TextBlock struct {
	ID        BlockID
	ContentID ContentID
	VersionID VersionID
	Index     int
	StartChar int
	EndChar   int
	Page      int
	Anchor    string
	Kind      BlockKind
}

func (b TextBlock) Validate() error {
	if b.ID == "" || b.ContentID == "" || b.VersionID == "" {
		return invalidf("text block has an empty id")
	}
	if b.Index < 0 {
		return invalidf("text block index %d", b.Index)
	}
	if b.StartChar < 0 || b.EndChar <= b.StartChar {
		return invalidf("text block range %d..%d", b.StartChar, b.EndChar)
	}
	if b.Page < 0 {
		return invalidf("text block page %d", b.Page)
	}
	if b.Anchor == "" {
		return invalidf("text block anchor is empty")
	}
	kind := b.Kind
	if kind == "" {
		kind = BlockParagraph
	}
	if !kind.Valid() {
		return invalidf("text block kind %q", b.Kind)
	}
	return nil
}

// MaxChunkRunes bounds one FTS row.
const MaxChunkRunes = 1200

type TextChunk struct {
	BlockID   BlockID
	ContentID ContentID
	VersionID VersionID
	Ordinal   int
	Text      string
}

func (c TextChunk) Validate() error {
	if c.BlockID == "" || c.ContentID == "" || c.VersionID == "" {
		return invalidf("text chunk has an empty id")
	}
	if c.Ordinal < 0 {
		return invalidf("text chunk ordinal %d", c.Ordinal)
	}
	if strings.TrimSpace(c.Text) == "" {
		return invalidf("text chunk is empty")
	}
	if n := len([]rune(c.Text)); n > MaxChunkRunes {
		return invalidf("text chunk has %d runes, limit %d", n, MaxChunkRunes)
	}
	return nil
}

// SplitTextChunks splits text without losing or reordering runes, preferring
// a whitespace boundary in the second half of each chunk.
func SplitTextChunks(text string, max int) []string {
	if text == "" || max <= 0 {
		return nil
	}
	runes := []rune(text)
	var chunks []string
	for len(runes) > 0 {
		cut := min(max, len(runes))
		if cut < len(runes) {
			for i := cut - 1; i >= cut/2; i-- {
				if unicode.IsSpace(runes[i]) {
					cut = i + 1
					break
				}
			}
		}
		chunks = append(chunks, string(runes[:cut]))
		runes = runes[cut:]
	}
	return chunks
}

func BuildChunks(block TextBlock, text string) []TextChunk {
	parts := SplitTextChunks(text, MaxChunkRunes)
	chunks := make([]TextChunk, len(parts))
	for i, part := range parts {
		chunks[i] = TextChunk{
			BlockID:   block.ID,
			ContentID: block.ContentID,
			VersionID: block.VersionID,
			Ordinal:   i,
			Text:      part,
		}
	}
	return chunks
}

func ValidateText(version ContentVersion, blocks []TextBlock, chunks []TextChunk) error {
	byID := make(map[BlockID]TextBlock, len(blocks))
	indexes := make(map[VersionID]map[int]bool)
	for _, b := range blocks {
		if err := b.Validate(); err != nil {
			return err
		}
		if b.VersionID != version.ID || b.ContentID != version.ContentID {
			return invalidf("block %s does not belong to version %s", b.ID, version.ID)
		}
		if byID[b.ID].ID != "" {
			return invalidf("duplicate block %s", b.ID)
		}
		if indexes[b.VersionID] == nil {
			indexes[b.VersionID] = map[int]bool{}
		}
		if indexes[b.VersionID][b.Index] {
			return invalidf("duplicate block index %d", b.Index)
		}
		indexes[b.VersionID][b.Index] = true
		byID[b.ID] = b
	}
	seen := make(map[BlockID]map[int]bool)
	for _, c := range chunks {
		if err := c.Validate(); err != nil {
			return err
		}
		block, ok := byID[c.BlockID]
		if !ok {
			return invalidf("chunk references unknown block %s", c.BlockID)
		}
		if c.VersionID != version.ID || c.ContentID != version.ContentID {
			return invalidf("chunk block %s does not belong to version %s", c.BlockID, version.ID)
		}
		if block.VersionID != c.VersionID {
			return invalidf("chunk block %s has a different version", c.BlockID)
		}
		if seen[c.BlockID] == nil {
			seen[c.BlockID] = map[int]bool{}
		}
		if seen[c.BlockID][c.Ordinal] {
			return invalidf("duplicate chunk ordinal %d for block %s", c.Ordinal, c.BlockID)
		}
		seen[c.BlockID][c.Ordinal] = true
	}
	return nil
}
