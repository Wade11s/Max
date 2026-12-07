package ingest

import (
	"bytes"
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

// buildPDF writes a one-page PDF with the given text and a deliberately
// minimal object table. It exists so the PDF path is tested without a large
// committed fixture.
func buildPDF(text string) []byte {
	escaped := strings.NewReplacer(`\`, `\\`, `(`, `\(`, `)`, `\)`).Replace(text)
	content := "BT /F1 10 Tf 40 760 Td 14 TL (" + escaped + ") Tj ET"
	objects := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(content), content),
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		"<< /Title (A test paper) /Author (Ada Lovelace) >>",
	}
	var buf bytes.Buffer
	buf.WriteString("%PDF-1.4\n")
	offsets := make([]int, len(objects)+1)
	for i, object := range objects {
		offsets[i+1] = buf.Len()
		fmt.Fprintf(&buf, "%d 0 obj\n%s\nendobj\n", i+1, object)
	}
	xref := buf.Len()
	fmt.Fprintf(&buf, "xref\n0 %d\n", len(objects)+1)
	buf.WriteString("0000000000 65535 f \n")
	for i := 1; i <= len(objects); i++ {
		fmt.Fprintf(&buf, "%010d 00000 n \n", offsets[i])
	}
	fmt.Fprintf(&buf, "trailer\n<< /Size %d /Root 1 0 R /Info 6 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objects)+1, xref)
	return buf.Bytes()
}

func TestExtractPDFReadsTextAndPages(t *testing.T) {
	text := strings.Repeat("PDF extraction keeps word boundaries and page numbers. ", 12)
	body := buildPDF(text)
	doc, err := ExtractPDF(context.Background(), body, domain.ContentPaper, "", time.Unix(1, 0))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(doc.Text, "PDF extraction keeps word boundaries") {
		t.Fatalf("text = %q", doc.Text[:200])
	}
	if len(doc.Blocks) != 1 || doc.Blocks[0].Page != 1 {
		t.Fatalf("blocks = %+v", doc.Blocks)
	}
	if doc.Parser != PDFParserID {
		t.Fatalf("parser = %q", doc.Parser)
	}
	if doc.Title != "A test paper" || doc.Author != "Ada Lovelace" {
		t.Fatalf("metadata = %q %q", doc.Title, doc.Author)
	}
	if !strings.Contains(doc.Retrieval, `"capture":"file"`) {
		t.Fatalf("retrieval = %s", doc.Retrieval)
	}
}

func TestExtractPDFRejectsEmpty(t *testing.T) {
	if _, err := ExtractPDF(context.Background(), nil, domain.ContentPaper, "", time.Unix(1, 0)); err == nil {
		t.Fatal("empty PDF accepted")
	}
	if _, err := ExtractPDF(context.Background(), []byte("not a pdf"), domain.ContentPaper, "", time.Unix(1, 0)); err == nil {
		t.Fatal("garbage PDF accepted")
	}
}
