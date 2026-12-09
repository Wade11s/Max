# Legacy extraction comparison

## Result

The final Rust extraction path matches the legacy Go output on the same fixtures.

- HTML: 1,411 characters, identical to the legacy normalized text.
- PDF: 7,359 characters after newline normalization, identical to the legacy normalized text.
- Both candidates use `TextView.plain_text` to preserve paragraph boundaries and the raw PDFium character stream to avoid clipping text at the page edge.

## Failed methods kept in the record

1. `readability-rs.text` returned 1,477 characters and dropped the paragraph breaks. `TextView.plain_text` on the extracted HTML restored all three paragraphs and produced the exact legacy text.
2. `pdfium-embed::page_text` truncated the smoke document to 4,918 bytes because its rectangle excluded text past the page edge. Reading `text_page.chars().iter().filter_map(unicode_string)` restored the full text. Newline normalization then matched all 7,359 characters.
3. The two-page probe PDF had too little text for the legacy 200-rune quality gate, so the comparison uses the baseline `pdfium-smoke.pdf` that the Go extractor had already accepted.

## Evidence

- `legacy-extract.json`: direct Go `ExtractHTML` and `ExtractPDF` output.
- `rust-html-textview-compare.log`: final Rust output.
- `mixed-extraction-parity-headless.log`, `mixed-extraction-parity-macos.log`: 14 and 8 checks.
- `rust-extraction-parity-headless.log`, `rust-extraction-parity-macos.log`: 20 and 3 checks.

The comparison command printed `html_equal True` and `pdf_equal_after_newline_normalization True`.

## Remaining scope

This proves one HTML fixture and one PDF fixture. It does not prove every real-world document. The full migration still needs the 20-item corpus, long PDF, anomaly paths, citation offsets, and a native picker acceptance run.
