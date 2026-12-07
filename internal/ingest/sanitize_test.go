package ingest

import "testing"

func TestSanitizeReplacesPDFiumHyphenMarker(t *testing.T) {
	if pdfiumHyphen != "\u0002" {
		t.Fatalf("pdfiumHyphen = %q, want U+0002", pdfiumHyphen)
	}
	if got, want := Sanitize("self"+pdfiumHyphen+"contained"), "self-contained"; got != want {
		t.Fatalf("Sanitize = %q, want %q", got, want)
	}
	if got, want := Sanitize("没有"+pdfiumHyphen+"空格"), "没有-空格"; got != want {
		t.Fatalf("Sanitize = %q, want %q", got, want)
	}
}
