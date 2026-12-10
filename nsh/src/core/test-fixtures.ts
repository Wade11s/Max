// Test-only fixtures. Nothing in production code imports this.

export function isolatedTestRoot(
  label: string,
  envDirOverride: string | undefined | null = null,
): string {
  const envDir =
    envDirOverride === null
      ? process.env.MAX_READER_DATA_DIR
      : envDirOverride;
  if (envDir === undefined || envDir === "") {
    throw new Error(
      "MAX_READER_DATA_DIR must be set to an isolated test directory; refusing to fall back to the real home",
    );
  }
  if (!envDir.startsWith("/")) {
    throw new Error("MAX_READER_DATA_DIR must be an absolute path");
  }
  const base = envDir.replace(/\/+$/, "") || "/";
  const suffix = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
  return `${base}/ts-slice1-${label}-${suffix}`;
}

// The preserved synthetic HTML parity fixture.
export const SAMPLE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Mode Probe Article</title>
<meta name="description" content="Same-input HTML extraction fixture for the NSH mode probe.">
</head>
<body>
<header>
  <nav>
    <a href="/">Home</a> <a href="/archive">Archive</a> <a href="/subscribe">Subscribe</a>
    <p>Navigation junk that extraction must drop. Menu, trending, latest, sign in, search.</p>
  </nav>
</header>
<aside>
  <h2>Related reading</h2>
  <p>Sidebar junk with links and teasers that extraction must drop.</p>
  <ul><li>Teaser one</li><li>Teaser two</li><li>Teaser three</li></ul>
</aside>
<main>
  <article>
    <h1>Mode Probe Article</h1>
    <p>Mode probe HTML marker alpha. This opening paragraph belongs to the main
    article body and carries enough connected prose for a readability scorer to
    recognise the article container instead of the navigation chrome around it.
    Local first software keeps the canonical copy of a document on the machine
    where it is read, and synchronised or exported copies are derived from that
    local truth rather than replacing it. The probe asserts this exact marker
    sentence after extraction in both candidate modes.</p>
    <p>Mode probe HTML marker beta. This second paragraph continues the same
    article with a distinct marker so a truncation bug cannot pass by returning
    only the first block. A reader that preserves citations needs stable text
    blocks, stable offsets into a normalised blob, and page locators where the
    source provides them. Extraction parity is therefore checked on normalised
    text and on a hash of that text, not on a screenshot or on a loose summary
    produced by either candidate.</p>
    <p>The closing paragraph repeats the storage half of the fixture in prose.
    A legacy database is copied before any write, foreign keys are enabled and
    checked, the schema version is asserted, one settings row is committed, one
    row is rolled back, and a bounded read returns at most two hundred and one
    rows. Those steps close this paragraph so the extracted text ends with the
    same sentence in the mixed probe and in the pure Rust probe.</p>
  </article>
</main>
<footer>
  <p>Footer junk: copyright, unsubscribe, share buttons and legal links.</p>
</footer>
</body>
</html>
`;

export const ARTICLE_P1 =
  "ALPHA marker 🙂 beta 中文 gamma delta citation target OMEGA. " +
  "This generated fixture paragraph carries enough connected prose for the readability scorer to recognise the article container instead of the navigation chrome around it on the page. " +
  "Local first software keeps the canonical copy of a document on the machine where it is read and derived copies never replace that local truth for later readers.";

export const ARTICLE_P2 =
  "Second paragraph stays plain for pointer and keyboard selection with enough additional words to pass the ordinary extraction quality checks in the pure TypeScript service tests today.";

export const ARTICLE_P2_RETRIED =
  "Replacement paragraph for the retry path stays plain for pointer and keyboard selection with enough additional words to pass the ordinary extraction quality checks in the pure TypeScript service tests today.";

export function articleHtml(secondParagraph: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Fixture Article</title>
</head>
<body>
<header><nav><p>Navigation junk that extraction must drop completely from the captured article body here.</p></nav></header>
<main>
  <article>
    <h1>Fixture Article</h1>
    <p>${ARTICLE_P1}</p>
    <p>${secondParagraph}</p>
  </article>
</main>
<footer><p>Footer junk that extraction must drop from the captured article body as well.</p></footer>
</body>
</html>
`;
}

function pdfStreamFor(lines: readonly string[]): string {
  const parts = ["BT", "/F1 20 Tf", "72 760 Td"];
  lines.forEach((line, index) => {
    if (index > 0) parts.push("0 -28 Td");
    parts.push(`(${line}) Tj`);
  });
  parts.push("ET");
  return `${parts.join("\n")}\n`;
}

// Deterministic two-page PDF with extractable text, built the same
// way as the mode-probe fixture generator. No timestamps.
export function makeSyntheticPdf(): Uint8Array {
  const page1 = pdfStreamFor([
    "Mode probe PDF page one marker alpha beta gamma delta epsilon zeta eta theta.",
    "Alpha page text for extraction parity carries enough ordinary words to pass",
    "the document quality checks without relying on any external fixture file.",
  ]);
  const page2 = pdfStreamFor([
    "Mode probe PDF page two marker alpha beta gamma delta epsilon zeta eta theta.",
    "Beta page text for extraction parity carries enough ordinary words to pass",
    "the document quality checks without relying on any external fixture file.",
  ]);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
      "/Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
      "/Contents 7 0 R /Resources << /Font << /F1 6 0 R >> >> >>",
    `<< /Length ${page1.length} >>\nstream\n${page1}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${page2.length} >>\nstream\n${page2}endstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n`;
  out += "00000000 65535 f \n";
  for (const offset of offsets) {
    out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  out +=
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ` +
    "/ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] >>\n" +
    `startxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

export function runeIndexOf(text: string, needle: string): number {
  const runes = [...text];
  const needles = [...needle];
  for (let i = 0; i + needles.length <= runes.length; i++) {
    let matches = true;
    for (let j = 0; j < needles.length; j++) {
      if (runes[i + j] !== needles[j]) {
        matches = false;
        break;
      }
    }
    if (matches) return i;
  }
  return -1;
}
