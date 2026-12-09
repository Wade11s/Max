package ingest

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/Wade11s/Max/internal/domain"
	"golang.org/x/text/unicode/norm"
)

// SanitizerID names the normalizer that every stored text passes through.
const SanitizerID = "nfc-text/v1"

// pdfiumHyphen is the U+0002 byte PDFium returns for a hyphen.
const pdfiumHyphen = "\u0002"

// Sanitize normalizes text without summarizing, translating, or reordering it.
func Sanitize(raw string) string {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	raw = strings.ReplaceAll(raw, pdfiumHyphen, "-")
	raw = norm.NFC.String(raw)
	raw = strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' {
			return r
		}
		if r == '\u000b' || r == '\u000c' || r == '\u0085' || r == '\u2028' || r == '\u2029' {
			return '\n'
		}
		if unicode.IsControl(r) {
			return ' '
		}
		if r == '\u00a0' || r == '\u2007' || r == '\u202f' {
			return ' '
		}
		return r
	}, raw)

	lines := strings.Split(raw, "\n")
	cleaned := make([]string, 0, len(lines))
	blank := 0
	for _, line := range lines {
		line = strings.Join(strings.Fields(line), " ")
		if line == "" {
			blank++
			if blank > 1 {
				continue
			}
			cleaned = append(cleaned, "")
			continue
		}
		blank = 0
		cleaned = append(cleaned, line)
	}
	return strings.TrimSpace(strings.Join(cleaned, "\n"))
}

// Paragraph is one readable unit of normalized text.
type Paragraph struct {
	Text string
	Page int
	Kind domain.BlockKind
}

// SplitParagraphs splits normalized text on blank lines. A paragraph that is
// only whitespace is dropped.
func SplitParagraphs(text string) []Paragraph {
	blocks := strings.Split(text, "\n\n")
	out := make([]Paragraph, 0, len(blocks))
	for _, block := range blocks {
		block = strings.TrimSpace(block)
		if block == "" {
			continue
		}
		kind := domain.BlockParagraph
		// A normalizer keeps paragraph text intact. Only the source's explicit
		// markers carry a kind; ordinary prose must remain a paragraph.
		if strings.HasPrefix(block, "> ") {
			kind = domain.BlockQuote
		} else if strings.HasPrefix(block, "```") {
			kind = domain.BlockCode
		} else if strings.HasPrefix(block, "# ") {
			kind = domain.BlockHeading
		} else if strings.HasPrefix(block, "- ") {
			kind = domain.BlockListItem
		}
		out = append(out, Paragraph{Text: block, Kind: kind})
	}
	return out
}

// BuildDocument joins paragraphs with a blank line and computes rune offsets
// for every block. Page is zero for HTML and the one-based page for PDF.
func BuildDocument(paragraphs []Paragraph, anchorPrefix string) (string, []Block) {
	var text strings.Builder
	blocks := make([]Block, 0, len(paragraphs))
	offset := 0
	for _, paragraph := range paragraphs {
		if paragraph.Kind == "" {
			paragraph.Kind = domain.BlockParagraph
		}
		text.WriteString(paragraph.Text)
		runes := utf8.RuneCountInString(paragraph.Text)
		index := len(blocks)
		blocks = append(blocks, Block{
			Index:     index,
			StartChar: offset,
			EndChar:   offset + runes,
			Page:      paragraph.Page,
			Anchor:    anchor(anchorPrefix, index, paragraph.Text),
			Text:      paragraph.Text,
			Kind:      paragraph.Kind,
		})
		offset += runes
		text.WriteString("\n\n")
		offset += 2
	}
	return strings.TrimSuffix(text.String(), "\n\n"), blocks
}
