package ingest

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/Wade11s/Max/internal/domain"
)

// Block is one normalized passage located by rune offsets in Document.Text.
type Block struct {
	Index     int
	StartChar int
	EndChar   int
	Page      int
	Anchor    string
	Text      string
	Kind      domain.BlockKind
}

// Failure is an extraction outcome with a stable code the UI can render.
type Failure struct {
	Code    string
	Message string
}

func (f *Failure) Error() string { return f.Code + ": " + f.Message }

func failf(code, format string, args ...any) *Failure {
	return &Failure{Code: code, Message: fmt.Sprintf(format, args...)}
}

func anchor(prefix string, index int, text string) string {
	sum := sha256.Sum256([]byte(text))
	return fmt.Sprintf("%s-%04d-%s", prefix, index, hex.EncodeToString(sum[:4]))
}

// CheckQuality rejects text that is missing a body, loses word boundaries, or
// is too short for its content type. It does not judge writing quality.
func CheckQuality(text string, contentType domain.ContentType) *Failure {
	trimmed := strings.TrimSpace(text)
	runes := utf8.RuneCountInString(trimmed)
	words := len(strings.Fields(trimmed))
	cjk := 0
	for _, r := range trimmed {
		if isCJKRune(r) {
			cjk++
		}
	}
	if cjk*4 > runes {
		words = runes / 3
	}
	minRunes, minWords := 200, 30
	if contentType == domain.ContentXPost {
		minRunes, minWords = 40, 5
	}
	if runes >= minRunes && hasConcatenatedText(trimmed) {
		return failf("concatenated_text", "the extracted text lost word boundaries")
	}
	if runes < minRunes || words < minWords {
		return failf("missing_body", "the page has %d characters and %d words; no article body was found", runes, words)
	}
	if bad := utf8.RuneError; strings.Count(trimmed, string(bad))*100 > runes*2 {
		return failf("encoding_failed", "the extracted text is mostly invalid UTF-8")
	}
	return nil
}

func hasConcatenatedText(text string) bool {
	letters, spaces, cjk := 0, 0, 0
	longestRun := 0
	run := 0
	for _, r := range text {
		switch {
		case isCJKRune(r):
			cjk++
			run = 0
		case unicode.IsLetter(r):
			letters++
			run++
			if run > longestRun {
				longestRun = run
			}
		case unicode.IsSpace(r):
			spaces++
			run = 0
		default:
			run = 0
		}
	}
	if letters == 0 || cjkOutweighsLetters(cjk, letters) {
		return false
	}
	if longestRun > 120 {
		return true
	}
	return letters > 1000 && spaces*100 < letters*2
}

func isCJKRune(r rune) bool {
	return unicode.Is(unicode.Han, r) || unicode.Is(unicode.Hiragana, r) || unicode.Is(unicode.Katakana, r) || unicode.Is(unicode.Hangul, r)
}

func cjkOutweighsLetters(cjk, letters int) bool {
	return cjk*2 > letters+cjk
}
