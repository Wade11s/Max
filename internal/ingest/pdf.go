package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/klippa-app/go-pdfium"
	"github.com/klippa-app/go-pdfium/references"
	"github.com/klippa-app/go-pdfium/requests"
	"github.com/klippa-app/go-pdfium/webassembly"
)

const (
	PDFParserID     = "pdfium-wasm/v1.21.6"
	maxPDFPages     = 500
	pdfPageTimeout  = 120 * time.Second
	pdfMinTextRunes = 200
)

var (
	pdfPoolOnce sync.Once
	pdfPool     pdfium.Pool
	pdfPoolErr  error
)

func getPDFPool() (pdfium.Pool, error) {
	pdfPoolOnce.Do(func() {
		pdfPool, pdfPoolErr = webassembly.Init(webassembly.Config{
			MinIdle:  0,
			MaxIdle:  1,
			MaxTotal: 2,
			Stdout:   io.Discard,
			Stderr:   io.Discard,
		})
	})
	return pdfPool, pdfPoolErr
}

// ExtractPDF reads text page by page with PDFium on WebAssembly. It never
// runs OCR and never renders the document.
func ExtractPDF(ctx context.Context, body []byte, contentType domain.ContentType, finalURL string, now time.Time) (Document, error) {
	if len(body) == 0 {
		return Document{}, failf("pdf_empty", "the PDF has no bytes")
	}
	pool, err := getPDFPool()
	if err != nil {
		return Document{}, failf("pdf_init_failed", "the PDF engine did not start: %v", err)
	}
	instance, err := pool.GetInstance(pdfPageTimeout)
	if err != nil {
		return Document{}, failf("pdf_init_failed", "the PDF engine is unavailable: %v", err)
	}
	defer instance.Close()

	doc, err := instance.OpenDocument(&requests.OpenDocument{File: &body})
	if err != nil {
		return Document{}, pdfFailure(err)
	}
	defer instance.FPDF_CloseDocument(&requests.FPDF_CloseDocument{Document: doc.Document})

	count, err := instance.FPDF_GetPageCount(&requests.FPDF_GetPageCount{Document: doc.Document})
	if err != nil {
		return Document{}, pdfFailure(err)
	}
	if count.PageCount < 1 {
		return Document{}, failf("pdf_empty", "the PDF has no pages")
	}
	if count.PageCount > maxPDFPages {
		return Document{}, failf("too_many_pages", "the PDF has %d pages; the limit is %d", count.PageCount, maxPDFPages)
	}

	paragraphs := make([]Paragraph, 0, count.PageCount)
	for i := 0; i < count.PageCount; i++ {
		if err := ctx.Err(); err != nil {
			return Document{}, failf("timeout", "PDF extraction was cancelled")
		}
		page, err := instance.GetPageText(&requests.GetPageText{
			Page: requests.Page{ByIndex: &requests.PageByIndex{Document: doc.Document, Index: i}},
		})
		if err != nil {
			return Document{}, pdfFailure(errors.New("page " + strconv.Itoa(i+1) + ": " + err.Error()))
		}
		text := Sanitize(page.Text)
		if text == "" {
			continue
		}
		paragraphs = append(paragraphs, Paragraph{Text: text, Page: i + 1})
	}
	normalized, blocks := BuildDocument(paragraphs, "pdf")
	if utf8.RuneCountInString(normalized) < pdfMinTextRunes {
		return Document{}, failf("pdf_no_text", "the PDF has no extractable text; it may be scanned")
	}
	if failure := CheckQuality(normalized, contentType); failure != nil {
		return Document{}, failure
	}
	capture := "file"
	if finalURL != "" {
		capture = "url"
	}
	title := pdfMeta(instance, doc.Document, "Title")
	author := pdfMeta(instance, doc.Document, "Author")
	meta, _ := json.Marshal(retrieval{
		Capture:   capture,
		FinalURL:  finalURL,
		Status:    200,
		FetchedAt: now.UTC().Format(time.RFC3339),
		Bytes:     int64(len(body)),
	})
	return Document{
		Type:      contentType,
		Title:     title,
		Author:    author,
		Parser:    PDFParserID,
		Retrieval: string(meta),
		Text:      normalized,
		Blocks:    blocks,
	}, nil
}

func pdfMeta(instance pdfium.Pdfium, doc references.FPDF_DOCUMENT, tag string) string {
	meta, err := instance.FPDF_GetMetaText(&requests.FPDF_GetMetaText{Document: doc, Tag: tag})
	if err != nil {
		return ""
	}
	return strings.TrimSpace(meta.Value)
}

func pdfFailure(err error) *Failure {
	message := strings.ToLower(err.Error())
	switch {
	case strings.Contains(message, "password"), strings.Contains(message, "encrypted"), strings.Contains(message, "security"):
		return failf("pdf_encrypted", "the PDF is encrypted")
	case strings.Contains(message, "timeout"), strings.Contains(message, "deadline"):
		return failf("timeout", "PDF extraction timed out")
	case strings.Contains(message, "no pages"), strings.Contains(message, "empty"):
		return failf("pdf_empty", "the PDF has no readable pages")
	default:
		return failf("pdf_failed", "PDF extraction failed: %v", err)
	}
}
