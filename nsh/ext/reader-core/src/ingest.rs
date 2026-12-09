use std::io::{Cursor, Read};

use nsh_base::text_view::TextView;
use pdfium_render::prelude::{PdfDocumentMetadataTagType, Pdfium as RawPdfium};
use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;
use url::Url;

use crate::domain::{BlockKind, CoreError, Document, Paragraph, Result, SourceKind, rfc3339};

pub const HTML_PARSER_ID: &str = "readability-rs/0.5+nsh-text-view/0.8.1";
pub const PDF_PARSER_ID: &str = "pdfium-render/0.9.3";
pub const SANITIZER_ID: &str = "nfc-text/v1";
const PDF_MIN_TEXT_RUNES: usize = 200;
const MAX_PDF_PAGES: usize = 500;
const MAX_CAPTURE_BYTES: usize = 25 * 1024 * 1024;

pub fn sanitize(raw: &str) -> String {
    let raw = raw
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\u{0002}', "-");
    let raw = raw.nfc().collect::<String>();
    let raw = raw
        .chars()
        .map(|character| match character {
            '\n' | '\t' => character,
            '\u{000b}' | '\u{000c}' | '\u{0085}' | '\u{2028}' | '\u{2029}' => '\n',
            '\u{00a0}' | '\u{2007}' | '\u{202f}' => ' ',
            character if character.is_control() => ' ',
            character => character,
        })
        .collect::<String>();
    let mut cleaned = Vec::new();
    let mut blank = false;
    for line in raw.lines() {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() {
            if !blank {
                cleaned.push(String::new());
            }
            blank = true;
        } else {
            blank = false;
            cleaned.push(line);
        }
    }
    cleaned.join("\n").trim().to_owned()
}

pub fn split_paragraphs(text: &str) -> Vec<Paragraph> {
    text.split("\n\n")
        .filter_map(|block| {
            let block = block.trim();
            if block.is_empty() {
                return None;
            }
            let kind = if block.starts_with("> ") {
                BlockKind::Quote
            } else if block.starts_with("```") {
                BlockKind::Code
            } else if block.starts_with("# ") {
                BlockKind::Heading
            } else if block.starts_with("- ") {
                BlockKind::ListItem
            } else {
                BlockKind::Paragraph
            };
            Some(Paragraph {
                text: block.to_owned(),
                page: None,
                kind,
            })
        })
        .collect()
}

pub fn build_text(paragraphs: &[Paragraph]) -> String {
    paragraphs
        .iter()
        .map(|paragraph| paragraph.text.as_str())
        .collect::<Vec<_>>()
        .join("\n\n")
}

pub fn block_anchor(prefix: &str, index: usize, text: &str) -> String {
    let digest = Sha256::digest(text.as_bytes());
    format!("{prefix}-{index:04}-{}", hex(&digest[..4]))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn is_cjk(character: char) -> bool {
    matches!(
        character as u32,
        0x3400..=0x4dbf
            | 0x4e00..=0x9fff
            | 0x3040..=0x30ff
            | 0xac00..=0xd7af
            | 0xf900..=0xfaff
    )
}

fn has_concatenated_text(text: &str) -> bool {
    let mut letters = 0;
    let mut spaces = 0;
    let mut cjk = 0;
    let mut longest = 0;
    let mut current = 0;
    for character in text.chars() {
        if is_cjk(character) {
            cjk += 1;
            current = 0;
        } else if character.is_alphabetic() {
            letters += 1;
            current += 1;
            longest = longest.max(current);
        } else if character.is_whitespace() {
            spaces += 1;
            current = 0;
        } else {
            current = 0;
        }
    }
    if letters == 0 || cjk * 2 > letters + cjk {
        return false;
    }
    longest > 120 || (letters > 1000 && spaces * 100 < letters * 2)
}

pub fn check_quality(text: &str, content_type: &str) -> Result<()> {
    let trimmed = text.trim();
    let runes = trimmed.chars().count();
    let cjk = trimmed
        .chars()
        .filter(|character| is_cjk(*character))
        .count();
    let mut words = trimmed.split_whitespace().count();
    if cjk * 4 > runes {
        words = runes / 3;
    }
    let (min_runes, min_words) = if content_type == "x_post" {
        (40, 5)
    } else {
        (200, 30)
    };
    if runes >= min_runes && has_concatenated_text(trimmed) {
        return Err(CoreError::new(
            "concatenated_text",
            "the extracted text lost word boundaries",
        ));
    }
    if runes < min_runes || words < min_words {
        return Err(CoreError::new(
            "missing_body",
            format!("the page has {runes} characters and {words} words; no article body was found"),
        ));
    }
    if trimmed
        .chars()
        .filter(|character| *character == char::REPLACEMENT_CHARACTER)
        .count()
        * 100
        > runes * 2
    {
        return Err(CoreError::new(
            "encoding_failed",
            "the extracted text is mostly invalid UTF-8",
        ));
    }
    Ok(())
}

fn visible_text(body: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for character in body.chars() {
        match character {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            character if !in_tag => out.push(character),
            _ => {}
        }
    }
    out
}

fn restricted(body: &[u8]) -> bool {
    let source = String::from_utf8_lossy(body).to_lowercase();
    const STRONG: &[&str] = &[
        "premium access",
        "subscribers only",
        "subscribe to continue",
        "subscribe to read",
        "purchase access",
        "rent this article",
        "you have reached your article limit",
        "institutional access required",
    ];
    if STRONG.iter().any(|marker| source.contains(marker)) {
        return true;
    }
    let visible = visible_text(&source);
    if visible.chars().count() > 3000 {
        return false;
    }
    const WEAK: &[&str] = &[
        "institutional access",
        "sign in to continue",
        "sign in to read",
        "access denied",
        "access to this page has been denied",
        "verify you are human",
        "enable javascript and cookies to continue",
        "this content is for members",
    ];
    WEAK.iter().any(|marker| visible.contains(marker))
}

pub fn extract_html(
    bytes: &[u8],
    final_url: &str,
    content_type: &str,
    now_ms: i64,
) -> Result<Document> {
    if restricted(bytes) {
        return Err(CoreError::new(
            "restricted",
            "the source shows an access restriction",
        ));
    }
    let parsed = Url::parse(final_url)
        .map_err(|error| CoreError::new("invalid_url", format!("invalid final URL: {error}")))?;
    let readable = readability::extract(
        &mut Cursor::new(bytes),
        &parsed,
        readability::ExtractOptions::default(),
    )
    .map_err(|error| CoreError::new("parse_failed", format!("readability failed: {error}")))?;
    if readable.content.trim().is_empty() {
        return Err(CoreError::new(
            "missing_body",
            "readability found no article body",
        ));
    }
    let raw_text = TextView::plain_text(TextView::parse_html(readable.content.clone(), None));
    let text = sanitize(&raw_text);
    check_quality(&text, content_type)?;
    let paragraphs = split_paragraphs(&text);
    let normalized = build_text(&paragraphs);
    let title = nonempty(&readable.title).unwrap_or_else(|| fallback_title(&parsed));
    let retrieval = serde_json::json!({
        "capture": "url",
        "final_url": final_url,
        "status": 200,
        "content_type": "text/html",
        "fetched_at": rfc3339(now_ms)?,
    });
    Ok(Document {
        source_kind: SourceKind::Html,
        content_type: content_type.to_owned(),
        title,
        author: String::new(),
        source: display_host(parsed.host_str().unwrap_or_default()),
        parser: HTML_PARSER_ID.to_owned(),
        sanitizer: SANITIZER_ID.to_owned(),
        retrieval: retrieval.to_string(),
        text: normalized,
        paragraphs,
    })
}

fn nonempty(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

fn fallback_title(url: &Url) -> String {
    url.path_segments()
        .and_then(|segments| segments.filter(|segment| !segment.is_empty()).next_back())
        .filter(|segment| !segment.is_empty())
        .map(str::to_owned)
        .or_else(|| url.host_str().map(str::to_owned))
        .unwrap_or_else(|| "Untitled".to_owned())
}

pub fn extract_pdf(
    bytes: &[u8],
    content_type: &str,
    final_url: &str,
    now_ms: i64,
) -> Result<Document> {
    if bytes.is_empty() {
        return Err(CoreError::new("pdf_empty", "the PDF has no bytes"));
    }
    let _pdfium = pdfium_embed::Pdfium::instance().map_err(|error| {
        CoreError::new(
            "pdf_init_failed",
            format!("PDF engine did not start: {error}"),
        )
    })?;
    let engine = RawPdfium::default();
    let document = engine
        .load_pdf_from_byte_slice(bytes, None)
        .map_err(|error| {
            let message = error.to_string().to_lowercase();
            if message.contains("password")
                || message.contains("encrypted")
                || message.contains("security")
            {
                CoreError::new("pdf_encrypted", "the PDF is encrypted")
            } else {
                CoreError::new("pdf_failed", format!("PDF extraction failed: {error}"))
            }
        })?;
    let page_count = document.pages().len() as usize;
    if page_count == 0 {
        return Err(CoreError::new("pdf_empty", "the PDF has no pages"));
    }
    if page_count > MAX_PDF_PAGES {
        return Err(CoreError::new(
            "too_many_pages",
            format!("the PDF has {page_count} pages; the limit is {MAX_PDF_PAGES}"),
        ));
    }
    let mut paragraphs = Vec::new();
    for index in 0..page_count {
        let page = document.pages().get(index as i32).map_err(|error| {
            CoreError::new("pdf_failed", format!("page {}: {error}", index + 1))
        })?;
        let text_page = page.text().map_err(|error| {
            CoreError::new("pdf_failed", format!("page {}: {error}", index + 1))
        })?;
        let raw = text_page
            .chars()
            .iter()
            .filter_map(|character| character.unicode_string())
            .collect::<String>();
        let text = sanitize(&raw);
        if !text.is_empty() {
            paragraphs.push(Paragraph {
                text,
                page: Some((index + 1) as i64),
                kind: BlockKind::Paragraph,
            });
        }
    }
    let normalized = build_text(&paragraphs);
    if normalized.chars().count() < PDF_MIN_TEXT_RUNES {
        return Err(CoreError::new(
            "pdf_no_text",
            "the PDF has no extractable text; it may be scanned",
        ));
    }
    check_quality(&normalized, content_type)?;
    let metadata = document.metadata();
    let title = metadata
        .get(PdfDocumentMetadataTagType::Title)
        .and_then(|tag| nonempty(tag.value()))
        .unwrap_or_else(|| "PDF document".to_owned());
    let author = metadata
        .get(PdfDocumentMetadataTagType::Author)
        .and_then(|tag| nonempty(tag.value()))
        .unwrap_or_default();
    let capture = if final_url.is_empty() { "file" } else { "url" };
    let retrieval = serde_json::json!({
        "capture": capture,
        "final_url": final_url,
        "status": 200,
        "fetched_at": rfc3339(now_ms)?,
        "bytes": bytes.len(),
    });
    Ok(Document {
        source_kind: SourceKind::Pdf,
        content_type: content_type.to_owned(),
        title,
        author,
        source: String::new(),
        parser: PDF_PARSER_ID.to_owned(),
        sanitizer: SANITIZER_ID.to_owned(),
        retrieval: retrieval.to_string(),
        text: normalized,
        paragraphs,
    })
}

#[derive(Debug, Clone, PartialEq)]
pub struct Canonical {
    pub url: String,
    pub fetch_url: String,
    pub aliases: Vec<String>,
    pub content_type: String,
    pub source: String,
}

const TRACKING: &[&str] = &[
    "fbclid",
    "gclid",
    "igshid",
    "mc_cid",
    "mc_eid",
    "ref_src",
    "ref_url",
    "si",
    "spm",
    "vero_conv",
    "vero_id",
    "yclid",
    "__twitter_impression",
    "_hsenc",
    "_hsmi",
    "mkt_tok",
    "trk",
    "trkCampaign",
    "sc_cid",
];

pub fn canonicalize(raw: &str) -> Result<Canonical> {
    let mut raw = raw.trim().to_owned();
    if raw.is_empty() {
        return Err(CoreError::invalid("URL is empty"));
    }
    if raw.len() > 4096 {
        return Err(CoreError::invalid("URL is longer than 4096 characters"));
    }
    if !raw.contains("://") && !raw.contains(':') {
        raw = format!("https://{raw}");
    }
    let mut url = Url::parse(&raw).map_err(|error| CoreError::invalid(error.to_string()))?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(CoreError::invalid(format!(
            "scheme {:?} is not supported",
            url.scheme()
        )));
    }
    if url.host_str().is_none() {
        return Err(CoreError::invalid("URL has no host"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(CoreError::invalid("URL carries credentials"));
    }
    url.set_fragment(None);
    let host = normalize_host(url.host_str().unwrap_or_default());
    let port = url.port();
    url.set_host(Some(&host))
        .map_err(|_| CoreError::invalid("invalid host"))?;
    if matches!(
        (url.scheme(), port),
        ("http", Some(80)) | ("https", Some(443))
    ) {
        url.set_port(None)
            .map_err(|_| CoreError::invalid("invalid port"))?;
    }
    let path = normalize_path(url.path());
    url.set_path(&path);
    let mut query = url.query_pairs().into_owned().collect::<Vec<_>>();
    query.retain(|(key, _)| {
        !TRACKING.contains(&key.as_str())
            && !key.starts_with("utm_")
            && !(host == "x.com" && (key == "s" || key == "t"))
    });
    query.sort_by(|a, b| a.0.cmp(&b.0));
    let query = query
        .into_iter()
        .map(|(key, value)| format!("{}={}", encode(&key), encode(&value)))
        .collect::<Vec<_>>()
        .join("&");
    url.set_query((!query.is_empty()).then_some(&query));
    let base = url.to_string();
    let mut aliases = vec![base.clone()];
    if path != "/" {
        aliases.push(if path.ends_with('/') {
            base.trim_end_matches('/').to_owned()
        } else {
            format!("{base}/")
        });
    }
    if host == "x.com" {
        aliases.push(base.replacen("https://x.com/", "https://twitter.com/", 1));
        aliases.push(base.replacen("https://x.com/", "https://www.twitter.com/", 1));
    }
    let mut canonical_url = base.clone();
    if host == "arxiv.org" {
        if let Some((id, version)) = arxiv_id(&path) {
            canonical_url = format!("https://arxiv.org/abs/{id}");
            aliases.extend([
                canonical_url.clone(),
                format!("https://arxiv.org/pdf/{id}"),
                format!("https://arxiv.org/abs/{id}{version}"),
                format!("https://arxiv.org/pdf/{id}{version}"),
            ]);
        }
    }
    aliases.sort();
    aliases.dedup();
    let content_type = infer_type(&host, &path);
    Ok(Canonical {
        url: canonical_url,
        fetch_url: base,
        aliases,
        content_type: content_type.to_owned(),
        source: display_host(&host),
    })
}

fn encode(value: &str) -> String {
    url::form_urlencoded::byte_serialize(value.as_bytes()).collect()
}

fn normalize_host(host: &str) -> String {
    let mut host = host.trim_end_matches('.').to_lowercase();
    if let Some(stripped) = host.strip_prefix("www.") {
        host = stripped.to_owned();
    }
    match host.as_str() {
        "twitter.com" | "mobile.twitter.com" | "mobile.x.com" => "x.com".to_owned(),
        _ => host,
    }
}

fn normalize_path(path: &str) -> String {
    if path.is_empty() {
        "/".to_owned()
    } else if path == "/" {
        path.to_owned()
    } else {
        path.trim_end_matches('/').to_owned()
    }
}

fn display_host(host: &str) -> String {
    match host.trim_start_matches("www.") {
        "x.com" => "X".to_owned(),
        "arxiv.org" => "arXiv".to_owned(),
        "nvlpubs.nist.gov" => "NIST".to_owned(),
        "modelcontextprotocol.io" => "Model Context Protocol".to_owned(),
        "agentclientprotocol.com" => "Agent Client Protocol".to_owned(),
        other => other.to_owned(),
    }
}

fn arxiv_id(path: &str) -> Option<(String, String)> {
    let path = path.trim_matches('/');
    for prefix in ["abs/", "pdf/"] {
        if let Some(rest) = path.strip_prefix(prefix) {
            let rest = rest.trim_end_matches(".pdf");
            if rest.is_empty()
                || rest.contains(char::is_whitespace)
                || (!rest.contains('.') && !rest.contains('/'))
            {
                return None;
            }
            if let Some(index) = rest.rfind('v') {
                if index > 0
                    && rest[index + 1..]
                        .chars()
                        .all(|character| character.is_ascii_digit())
                {
                    return Some((rest[..index].to_owned(), rest[index..].to_owned()));
                }
            }
            return Some((rest.to_owned(), String::new()));
        }
    }
    None
}

fn infer_type(host: &str, path: &str) -> &'static str {
    if host == "x.com" && path.contains("/status/") {
        return "x_post";
    }
    if matches!(
        host,
        "arxiv.org"
            | "doi.org"
            | "dx.doi.org"
            | "aclanthology.org"
            | "openreview.net"
            | "jmlr.org"
            | "proceedings.mlr.press"
            | "papers.nips.cc"
            | "dl.acm.org"
            | "ieeexplore.ieee.org"
    ) {
        return "paper";
    }
    if (host == "w3.org" && path.starts_with("/TR/"))
        || host.ends_with("nist.gov")
        || matches!(
            host,
            "owasp.org" | "modelcontextprotocol.io" | "agentclientprotocol.com"
        )
        || host.contains("research.")
        || (host == "openai.com" && path.starts_with("/research/"))
        || (host == "anthropic.com" && path.starts_with("/research/"))
    {
        return "tech_report";
    }
    "blog"
}

pub struct Fetched {
    pub bytes: Vec<u8>,
    pub final_url: String,
    pub media_type: String,
}

pub fn fetch(url: &str, user_agent: &str) -> Result<Fetched> {
    let client = reqwest::blocking::Client::builder()
        .user_agent(user_agent)
        .timeout(std::time::Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|error| CoreError::new("fetch_failed", error.to_string()))?;
    let response = client
        .get(url)
        .send()
        .map_err(|error| CoreError::new("fetch_failed", error.to_string()))?;
    let status = response.status();
    if !status.is_success() {
        return Err(CoreError::new(
            "http_status",
            format!("source returned HTTP {status}"),
        ));
    }
    let final_url = response.url().to_string();
    let media_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or_default()
        .to_owned();
    let mut bytes = Vec::new();
    response
        .take((MAX_CAPTURE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| CoreError::new("read_failed", error.to_string()))?;
    if bytes.len() > MAX_CAPTURE_BYTES {
        return Err(CoreError::new(
            "too_large",
            format!("source exceeds {MAX_CAPTURE_BYTES} bytes"),
        ));
    }
    Ok(Fetched {
        bytes,
        final_url,
        media_type,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitization_and_block_anchors_match_legacy_shape() {
        let clean = sanitize("  A\u{00a0}B\r\n\r\n\r\nC\u{0002}D  ");
        assert_eq!(clean, "A B\n\nC-D");
        let paragraphs = split_paragraphs(&clean);
        assert_eq!(paragraphs.len(), 2);
        let text = build_text(&paragraphs);
        assert_eq!(text, "A B\n\nC-D");
        assert!(block_anchor("html", 0, "A B").starts_with("html-0000-"));
    }

    #[test]
    fn canonical_urls_remove_tracking_and_aliases() {
        let canonical =
            canonicalize("https://www.x.com/user/status/42/?utm_source=x&s=20&t=abc").unwrap();
        assert_eq!(canonical.url, "https://x.com/user/status/42");
        assert_eq!(canonical.content_type, "x_post");
        assert!(
            canonical
                .aliases
                .contains(&"https://twitter.com/user/status/42".to_owned())
        );
    }

    #[test]
    fn quality_rejects_short_documents() {
        assert_eq!(
            check_quality("too short", "blog").unwrap_err().code,
            "missing_body"
        );
    }

    fn root() -> std::path::PathBuf {
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
    }

    #[test]
    fn html_extraction_matches_legacy_text_blocks_and_anchors() {
        let path = root().join(".scratch/nsh-migration/mode-probes/mixed/fixtures/sample.html");
        let bytes =
            std::fs::read(&path).unwrap_or_else(|error| panic!("read {}: {error}", path.display()));
        let document = extract_html(
            &bytes,
            "https://example.invalid/probe/article",
            "blog",
            1_700_000_000_000,
        )
        .unwrap();
        assert_eq!(document.title, "Mode Probe Article");
        assert_eq!(document.text.chars().count(), 1411);
        assert_eq!(document.paragraphs.len(), 3);
        let expected = [
            (0, 500, "html-0000-8ef984c5"),
            (502, 976, "html-0001-b9771057"),
            (978, 1411, "html-0002-a098e6bf"),
        ];
        let mut offset = 0;
        for (index, paragraph) in document.paragraphs.iter().enumerate() {
            let end = offset + paragraph.text.chars().count();
            assert_eq!((offset, end), (expected[index].0, expected[index].1));
            assert_eq!(
                block_anchor("html", index, &paragraph.text),
                expected[index].2
            );
            offset = end + 2;
        }
        assert_eq!(build_text(&document.paragraphs), document.text);
    }

    #[test]
    fn pdf_extraction_matches_legacy_text_page_and_anchor() {
        let path = root().join(".scratch/nsh-migration/baseline/runs/bl-corpus-1/evidence/corpus-acceptance/pdfium-smoke.pdf");
        let bytes =
            std::fs::read(&path).unwrap_or_else(|error| panic!("read {}: {error}", path.display()));
        let document = extract_pdf(&bytes, "paper", "", 1_700_000_000_000).unwrap();
        assert_eq!(document.text.chars().count(), 7359);
        assert_eq!(document.paragraphs.len(), 1);
        let block = &document.paragraphs[0];
        assert_eq!(block.page, Some(1));
        assert_eq!(block_anchor("pdf", 0, &block.text), "pdf-0000-56c36e93");
    }
}
