package agent

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"unicode"

	"github.com/Wade11s/Max/internal/domain"
)

const (
	envelopeOpen = "<final_json>"
	envelopeEnd  = "</final_json>"

	maxClaimRunes  = 600
	maxReplyRunes  = 4000
	maxQuoteRunes  = 1000
	maxClaims      = 8
	maxClaimQuotes = 4
	maxReplyQuotes = 6
)

// Result is a validated answer. Citations have block offsets but the caller
// fills the version before a store commit.
type Result struct {
	Kind        domain.TaskKind
	Claims      []domain.Claim
	Message     string
	Diagnostics int
}

type Envelope struct {
	Claims          []EnvelopeClaim          `json:"claims"`
	Message         string                   `json:"message"`
	Quotes          []string                 `json:"quotes"`
	Relations       []EnvelopeRelation       `json:"relations"`
	Recommendations []EnvelopeRecommendation `json:"recommendations"`
	TagOperations   []json.RawMessage        `json:"tag_operations"`
}

type EnvelopeClaim struct {
	Text   string   `json:"text"`
	Quotes []string `json:"quotes"`
}

// HasEnvelope reports whether streamed text has reached the answer envelope.
// Adapters use it to time the first answer text instead of provider preamble.
func HasEnvelope(text string) bool { return strings.Contains(text, envelopeOpen) }

// ExtractEnvelope returns the last complete <final_json> block. Text outside it
// is diagnostics, never answer text.
func ExtractEnvelope(text string) (string, int, error) {
	end := strings.LastIndex(text, envelopeEnd)
	if end < 0 {
		return "", 0, Errorf(CodeInvalidOutput, "the answer has no final_json envelope")
	}
	start := strings.LastIndex(text[:end], envelopeOpen)
	if start < 0 {
		return "", 0, Errorf(CodeInvalidOutput, "the answer has no final_json envelope")
	}
	body := text[start+len(envelopeOpen) : end]
	if strings.TrimSpace(body) == "" {
		return "", 0, Errorf(CodeInvalidOutput, "the final_json envelope is empty")
	}
	outside := text[:start] + text[end+len(envelopeEnd):]
	return body, len(outside), nil
}

// ParseEnvelope decodes one envelope strictly. Unknown fields fail closed.
func ParseEnvelope(body string) (Envelope, error) {
	decoder := json.NewDecoder(bytes.NewReader([]byte(body)))
	decoder.DisallowUnknownFields()
	var envelope Envelope
	if err := decoder.Decode(&envelope); err != nil {
		return Envelope{}, Errorf(CodeInvalidOutput, "the final_json envelope is not valid JSON")
	}
	var trailing json.RawMessage
	if err := decoder.Decode(&trailing); err == nil {
		return Envelope{}, Errorf(CodeInvalidOutput, "the final_json envelope has trailing data")
	} else if !errors.Is(err, io.EOF) {
		return Envelope{}, Errorf(CodeInvalidOutput, "the final_json envelope has trailing data")
	}
	return envelope, nil
}

func ParseResult(kind domain.TaskKind, language domain.Language, text string, blocks []SourceBlock) (Result, error) {
	body, diagnostics, err := ExtractEnvelope(text)
	if err != nil {
		return Result{}, err
	}
	envelope, err := ParseEnvelope(body)
	if err != nil {
		return Result{}, err
	}
	result := Result{Kind: kind, Diagnostics: diagnostics}
	if len(envelope.Relations) != 0 || len(envelope.Recommendations) != 0 || len(envelope.TagOperations) != 0 {
		return Result{}, Errorf(CodeInvalidOutput, "only a relation task may return relations, recommendations, or tag operations")
	}
	switch kind {
	case domain.TaskSummarize:
		if envelope.Message != "" || len(envelope.Quotes) != 0 {
			return Result{}, Errorf(CodeInvalidOutput, "a summary answer may only contain claims")
		}
		if len(envelope.Claims) == 0 || len(envelope.Claims) > maxClaims {
			return Result{}, Errorf(CodeInvalidOutput, "a summary needs 1 to %d claims", maxClaims)
		}
		result.Claims = make([]domain.Claim, 0, len(envelope.Claims))
		for index, raw := range envelope.Claims {
			claimText, err := answerText(raw.Text, maxClaimRunes, language)
			if err != nil {
				return Result{}, Errorf(CodeInvalidOutput, "claim %d: %s", index+1, err)
			}
			if len(raw.Quotes) == 0 || len(raw.Quotes) > maxClaimQuotes {
				return Result{}, Errorf(CodeInvalidOutput, "claim %d needs 1 to %d quotes", index+1, maxClaimQuotes)
			}
			citations, err := ResolveQuotes(blocks, raw.Quotes)
			if err != nil {
				return Result{}, Errorf(CodeInvalidOutput, "claim %d: %s", index+1, err)
			}
			result.Claims = append(result.Claims, domain.Claim{Text: claimText, Citations: citations})
		}
		return result, nil
	case domain.TaskChat:
		if len(envelope.Claims) != 0 {
			return Result{}, Errorf(CodeInvalidOutput, "a chat answer may not contain claims")
		}
		message, err := answerText(envelope.Message, maxReplyRunes, language)
		if err != nil {
			return Result{}, Errorf(CodeInvalidOutput, "reply: %s", err)
		}
		if len(envelope.Quotes) > maxReplyQuotes {
			return Result{}, Errorf(CodeInvalidOutput, "a reply allows at most %d quotes", maxReplyQuotes)
		}
		citations, err := ResolveQuotes(blocks, envelope.Quotes)
		if err != nil {
			return Result{}, Errorf(CodeInvalidOutput, "reply: %s", err)
		}
		result.Message = message
		if len(citations) > 0 {
			result.Claims = []domain.Claim{{Text: message, Citations: citations}}
		}
		return result, nil
	case domain.TaskDiscoverRelations:
		return Result{}, Errorf(CodeInvalidOutput, "a relation answer needs ParseRelationResult")
	default:
		return Result{}, Errorf(CodeInvalidOutput, "task kind %q has no output contract", kind)
	}
}

func (r Result) ReplyCitations() []domain.Citation {
	if len(r.Claims) == 0 {
		return nil
	}
	return r.Claims[0].Citations
}

func answerText(value string, limit int, language domain.Language) (string, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return "", fmt.Errorf("is empty")
	}
	if len([]rune(trimmed)) > limit {
		return "", fmt.Errorf("is longer than %d characters", limit)
	}
	if language == domain.LanguageChinese && !hasHan(trimmed) {
		return "", fmt.Errorf("is not written in Simplified Chinese")
	}
	return trimmed, nil
}

func hasHan(text string) bool {
	for _, r := range text {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

// ResolveQuotes locates each quote in the supplied blocks and returns exact
// rune offsets. An unlocatable quote rejects the whole answer.
func ResolveQuotes(blocks []SourceBlock, quotes []string) ([]domain.Citation, error) {
	citations := make([]domain.Citation, 0, len(quotes))
	seen := map[string]bool{}
	for _, raw := range quotes {
		quote := strings.TrimSpace(raw)
		if quote == "" {
			return nil, fmt.Errorf("has an empty quote")
		}
		if len([]rune(quote)) > maxQuoteRunes {
			return nil, fmt.Errorf("has a quote longer than %d characters", maxQuoteRunes)
		}
		block, localStart, localEnd, found := locateQuote(blocks, quote)
		if !found {
			return nil, fmt.Errorf("quotes text that is not in the supplied blocks")
		}
		key := fmt.Sprintf("%s:%d", block.ID, localStart)
		if seen[key] {
			continue
		}
		seen[key] = true
		citations = append(citations, domain.Citation{
			BlockID:   block.ID,
			Quote:     quote,
			StartChar: block.StartChar + localStart,
			EndChar:   block.StartChar + localEnd,
			Page:      block.Page,
		})
	}
	return citations, nil
}

func locateQuote(blocks []SourceBlock, quote string) (SourceBlock, int, int, bool) {
	for _, block := range blocks {
		start, end, err := domain.LocateQuote(block.Text, quote, 0)
		if err == nil {
			return block, start, end, true
		}
	}
	return SourceBlock{}, 0, 0, false
}
