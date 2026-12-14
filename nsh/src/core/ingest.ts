import { getDocument } from "../../vendor/pdf.mjs";
import * as pdfWorker from "../../vendor/pdf.worker.mjs";
import { extractReadable } from "../../vendor/readability.mjs";
import { sha256TextHex } from "./hash";
import { installStructuredClone } from "./structured-clone";
import {
  CoreError,
  runeCount,
  rfc3339,
  type BlockKind,
  type Document,
  type Paragraph,
} from "./types";

export const HTML_PARSER_ID = "mozilla-readability/0.6.0+linkedom/0.18.15+nsh-ts/v1";
export const PDF_PARSER_ID = "pdfjs-dist/6.5.438-legacy+nsh-ts/v1";
export const SANITIZER_ID = "nfc-text/v1";
const PDF_MIN_TEXT_RUNES = 200;
const MAX_PDF_PAGES = 500;
export const MAX_CAPTURE_BYTES = 25 * 1024 * 1024;
export const FETCH_USER_AGENT = "MaxReader/0.1 (+https://github.com/Wade11s/Max)";
export const FETCH_TIMEOUT_MS = 30000;
export const MAX_REDIRECTS = 5;

function charStep(raw: string): string {
  const replaced = raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u0002/g, "-")
    .normalize("NFC");
  let out = "";
  for (const character of replaced) {
    if (character === "\n" || character === "\t") {
      out += character;
    } else if (
      character === "\u000b" ||
      character === "\u000c" ||
      character === "\u0085" ||
      character === "\u2028" ||
      character === "\u2029"
    ) {
      out += "\n";
    } else if (
      character === "\u00a0" ||
      character === "\u2007" ||
      character === "\u202f"
    ) {
      out += " ";
    } else {
      const cp = character.codePointAt(0) ?? 0;
      out += cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) ? " " : character;
    }
  }
  return out;
}

export function sanitize(raw: string): string {
  const mapped = charStep(raw);
  const cleaned: string[] = [];
  let blank = false;
  for (const line of mapped.split("\n")) {
    const joined = line.split(/\s+/u).filter(Boolean).join(" ");
    if (joined === "") {
      if (!blank) cleaned.push("");
      blank = true;
    } else {
      blank = false;
      cleaned.push(joined);
    }
  }
  return cleaned.join("\n").trim();
}

function kindByPrefix(block: string): BlockKind {
  if (block.startsWith("> ")) return "quote";
  if (block.startsWith("```")) return "code";
  if (block.startsWith("# ")) return "heading";
  if (block.startsWith("- ")) return "list_item";
  return "paragraph";
}

export function splitParagraphs(text: string): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  for (const rawBlock of text.split("\n\n")) {
    const block = rawBlock.trim();
    if (block === "") continue;
    paragraphs.push({ text: block, page: null, kind: kindByPrefix(block) });
  }
  return paragraphs;
}

export function buildText(paragraphs: readonly Paragraph[]): string {
  return paragraphs.map((paragraph) => paragraph.text).join("\n\n");
}

export function blockAnchor(prefix: string, index: number, text: string): string {
  const digest = sha256TextHex(text).slice(0, 8);
  return `${prefix}-${String(index).padStart(4, "0")}-${digest}`;
}

function isCjk(codePoint: number): boolean {
  return (
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0x3040 && codePoint <= 0x30ff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff)
  );
}

const ALPHABETIC_RE: RegExp = (() => {
  const candidates = [
    "\\p{Alphabetic}",
    "[\\p{L}\\p{M}\\p{Nd}\\p{Pc}\\p{Join_Control}]",
    "[A-Za-zÀ-ɏͰ-῿぀-ヿ一-鿿가-힯]",
  ];
  for (const pattern of candidates) {
    try {
      const re = new RegExp(pattern, "u");
      if (re.test("a")) return re;
    } catch {
      // Fall through to the next candidate.
    }
  }
  return /[A-Za-z]/u;
})();

function hasConcatenatedText(text: string): boolean {
  let letters = 0;
  let spaces = 0;
  let cjk = 0;
  let longest = 0;
  let current = 0;
  for (const character of text) {
    const cp = character.codePointAt(0) ?? 0;
    if (isCjk(cp)) {
      cjk += 1;
      current = 0;
    } else if (ALPHABETIC_RE.test(character)) {
      letters += 1;
      current += 1;
      if (current > longest) longest = current;
    } else if (/\s/u.test(character)) {
      spaces += 1;
      current = 0;
    } else {
      current = 0;
    }
  }
  if (letters === 0 || cjk * 2 > letters + cjk) return false;
  return longest > 120 || (letters > 1000 && spaces * 100 < letters * 2);
}

export function checkQuality(text: string, contentType: string): void {
  const trimmed = text.trim();
  const runes = runeCount(trimmed);
  let cjk = 0;
  let replacement = 0;
  for (const character of trimmed) {
    const cp = character.codePointAt(0) ?? 0;
    if (isCjk(cp)) cjk += 1;
    if (cp === 0xfffd) replacement += 1;
  }
  let words = trimmed.split(/\s+/u).filter(Boolean).length;
  if (cjk * 4 > runes) words = Math.floor(runes / 3);
  const [minRunes, minWords] =
    contentType === "x_post" ? [40, 5] : [200, 30];
  if (runes >= minRunes && hasConcatenatedText(trimmed)) {
    throw new CoreError("concatenated_text", "the extracted text lost word boundaries");
  }
  if (runes < minRunes || words < minWords) {
    throw new CoreError(
      "missing_body",
      `the page has ${runes} characters and ${words} words; no article body was found`,
    );
  }
  if (replacement * 100 > runes * 2) {
    throw new CoreError("encoding_failed", "the extracted text is mostly invalid UTF-8");
  }
}

function visibleText(body: string): string {
  let out = "";
  let inTag = false;
  for (const character of body) {
    if (character === "<") {
      inTag = true;
    } else if (character === ">") {
      inTag = false;
      out += " ";
    } else if (!inTag) {
      out += character;
    }
  }
  return out;
}

const RESTRICTED_STRONG = [
  "premium access",
  "subscribers only",
  "subscribe to continue",
  "subscribe to read",
  "purchase access",
  "rent this article",
  "you have reached your article limit",
  "institutional access required",
];

const RESTRICTED_WEAK = [
  "institutional access",
  "sign in to continue",
  "sign in to read",
  "access denied",
  "access to this page has been denied",
  "verify you are human",
  "enable javascript and cookies to continue",
  "this content is for members",
];

export function restricted(bytes: Uint8Array): boolean {
  const source = new TextDecoder("utf-8").decode(bytes).toLowerCase();
  if (RESTRICTED_STRONG.some((marker) => source.includes(marker))) return true;
  const visible = visibleText(source);
  if (runeCount(visible) > 3000) return false;
  return RESTRICTED_WEAK.some((marker) => visible.includes(marker));
}

function nonempty(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function fallbackTitle(url: URL): string {
  const segments = url.pathname.split("/").filter((segment) => segment !== "");
  const last = segments.length > 0 ? segments[segments.length - 1] : "";
  if (last !== "") {
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  }
  return url.hostname !== "" ? url.hostname : "Untitled";
}

export function displayHost(host: string): string {
  let stripped = host;
  while (stripped.startsWith("www.")) stripped = stripped.slice(4);
  switch (stripped) {
    case "x.com":
      return "X";
    case "arxiv.org":
      return "arXiv";
    case "nvlpubs.nist.gov":
      return "NIST";
    case "modelcontextprotocol.io":
      return "Model Context Protocol";
    case "agentclientprotocol.com":
      return "Agent Client Protocol";
    default:
      return stripped;
  }
}

export function extractHtml(
  bytes: Uint8Array,
  finalUrl: string,
  contentType: string,
  now: number,
): Document {
  if (restricted(bytes)) {
    throw new CoreError("restricted", "the source shows an access restriction");
  }
  let parsed: URL;
  try {
    parsed = new URL(finalUrl);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CoreError("invalid_url", `invalid final URL: ${message}`);
  }
  const html = new TextDecoder("utf-8").decode(bytes);
  let article: ReturnType<typeof extractReadable>;
  try {
    article = extractReadable(html, finalUrl);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CoreError("parse_failed", `readability failed: ${message}`);
  }
  if (article.content.trim() === "") {
    throw new CoreError("missing_body", "readability found no article body");
  }
  const kinded = article.blocks
    .map((block) => ({
      kind: block.kind,
      text: charStep(block.text).replace(/\s+/gu, " ").trim(),
    }))
    .filter((block) => block.text !== "");
  const joined = kinded.map((block) => block.text).join("\n\n");
  const text = sanitize(joined);
  checkQuality(text, contentType);
  const split = splitParagraphs(text);
  const paragraphs: Paragraph[] = split.map((paragraph, index) => {
    if (index < kinded.length && kinded.length === split.length) {
      const kind = kinded[index].kind;
      if (
        kind === "paragraph" ||
        kind === "heading" ||
        kind === "quote" ||
        kind === "code" ||
        kind === "list_item"
      ) {
        return { text: paragraph.text, page: null, kind };
      }
    }
    return paragraph;
  });
  const normalized = buildText(paragraphs);
  const title = nonempty(article.title) ?? fallbackTitle(parsed);
  const retrieval = JSON.stringify({
    capture: "url",
    final_url: finalUrl,
    status: 200,
    content_type: "text/html",
    fetched_at: rfc3339(now),
  });
  return {
    sourceKind: "html",
    contentType,
    title,
    author: "",
    source: displayHost(parsed.hostname),
    parser: HTML_PARSER_ID,
    sanitizer: SANITIZER_ID,
    retrieval,
    text: normalized,
    paragraphs,
  };
}

type PdfDocumentLike = {
  numPages: number;
  getPage: (page: number) => Promise<{
    getTextContent(): Promise<{ items: { str?: string }[] }>;
  }>;
  getMetadata?: () => Promise<{
    info?: { Title?: string; Author?: string };
  }>;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function extractPdf(
  bytes: Uint8Array,
  contentType: string,
  finalUrl: string,
  now: number,
): Promise<Document> {
  if (bytes.length === 0) {
    throw new CoreError("pdf_empty", "the PDF has no bytes");
  }
  installStructuredClone();
  (globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfWorker;
  const task = getDocument({
    data: bytes.slice(),
    disableAutoFetch: true,
    disableStream: true,
    useWasm: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
  });
  let pdf: PdfDocumentLike;
  try {
    pdf = (await task.promise) as unknown as PdfDocumentLike;
  } catch (error) {
    const message = errorMessage(error).toLowerCase();
    if (
      message.includes("password") ||
      message.includes("encrypted") ||
      message.includes("security")
    ) {
      throw new CoreError("pdf_encrypted", "the PDF is encrypted");
    }
    throw new CoreError("pdf_failed", `PDF extraction failed: ${errorMessage(error)}`);
  }
  try {
    const pageCount = pdf.numPages;
    if (pageCount === 0) {
      throw new CoreError("pdf_empty", "the PDF has no pages");
    }
    if (pageCount > MAX_PDF_PAGES) {
      throw new CoreError(
        "too_many_pages",
        `the PDF has ${pageCount} pages; the limit is ${MAX_PDF_PAGES}`,
      );
    }
    const paragraphs: Paragraph[] = [];
    for (let index = 0; index < pageCount; index++) {
      let raw: string;
      try {
        const page = await pdf.getPage(index + 1);
        const content = await page.getTextContent();
        raw = content.items.map((item) => item.str ?? "").join("\n");
      } catch (error) {
        if (error instanceof CoreError) throw error;
        throw new CoreError("pdf_failed", `page ${index + 1}: ${errorMessage(error)}`);
      }
      const text = sanitize(raw);
      if (text !== "") {
        paragraphs.push({ text, page: index + 1, kind: "paragraph" });
      }
    }
    const normalized = buildText(paragraphs);
    if (runeCount(normalized) < PDF_MIN_TEXT_RUNES) {
      throw new CoreError(
        "pdf_no_text",
        "the PDF has no extractable text; it may be scanned",
      );
    }
    checkQuality(normalized, contentType);
    let title = "PDF document";
    let author = "";
    try {
      const metadata = pdf.getMetadata ? await pdf.getMetadata() : undefined;
      title = nonempty(metadata?.info?.Title ?? "") ?? title;
      author = nonempty(metadata?.info?.Author ?? "") ?? author;
    } catch {
      // Metadata is advisory; extraction already succeeded.
    }
    const retrieval = JSON.stringify({
      capture: finalUrl === "" ? "file" : "url",
      final_url: finalUrl,
      status: 200,
      fetched_at: rfc3339(now),
      bytes: bytes.length,
    });
    return {
      sourceKind: "pdf",
      contentType,
      title,
      author,
      source: "",
      parser: PDF_PARSER_ID,
      sanitizer: SANITIZER_ID,
      retrieval,
      text: normalized,
      paragraphs,
    };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

export type Canonical = {
  url: string;
  fetchUrl: string;
  aliases: string[];
  contentType: string;
  source: string;
};

const TRACKING_PARAMS = new Set([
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
]);

function normalizeHost(host: string): string {
  let normalized = host.replace(/\.+$/u, "").toLowerCase();
  if (normalized.startsWith("www.")) normalized = normalized.slice(4);
  switch (normalized) {
    case "twitter.com":
    case "mobile.twitter.com":
    case "mobile.x.com":
      return "x.com";
    default:
      return normalized;
  }
}

function normalizePath(path: string): string {
  if (path === "" || path === "/") return "/";
  return path.replace(/\/+$/u, "");
}

function encodeFormComponent(value: string): string {
  let out = "";
  for (const byte of new TextEncoder().encode(value)) {
    const ch = String.fromCharCode(byte);
    if (
      (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) ||
      (byte >= 0x30 && byte <= 0x39) ||
      ch === "*" ||
      ch === "-" ||
      ch === "." ||
      ch === "_"
    ) {
      out += ch;
    } else if (byte === 0x20) {
      out += "+";
    } else {
      out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return out;
}

function arxivId(path: string): { id: string; version: string } | null {
  const trimmed = path.replace(/^\/+|\/+$/gu, "");
  for (const prefix of ["abs/", "pdf/"]) {
    if (trimmed.startsWith(prefix)) {
      const rest = trimmed.slice(prefix.length).replace(/\.pdf$/u, "");
      if (
        rest === "" ||
        /\s/u.test(rest) ||
        (!rest.includes(".") && !rest.includes("/"))
      ) {
        return null;
      }
      const vIndex = rest.lastIndexOf("v");
      if (
        vIndex > 0 &&
        rest.slice(vIndex + 1).split("").every((ch) => ch >= "0" && ch <= "9") &&
        rest.slice(vIndex + 1) !== ""
      ) {
        return { id: rest.slice(0, vIndex), version: rest.slice(vIndex) };
      }
      return { id: rest, version: "" };
    }
  }
  return null;
}

function inferType(host: string, path: string): string {
  if (host === "x.com" && path.includes("/status/")) return "x_post";
  if (
    [
      "arxiv.org",
      "doi.org",
      "dx.doi.org",
      "aclanthology.org",
      "openreview.net",
      "jmlr.org",
      "proceedings.mlr.press",
      "papers.nips.cc",
      "dl.acm.org",
      "ieeexplore.ieee.org",
    ].includes(host)
  ) {
    return "paper";
  }
  if (
    (host === "w3.org" && path.startsWith("/TR/")) ||
    host.endsWith("nist.gov") ||
    ["owasp.org", "modelcontextprotocol.io", "agentclientprotocol.com"].includes(host) ||
    host.includes("research.") ||
    (host === "openai.com" && path.startsWith("/research/")) ||
    (host === "anthropic.com" && path.startsWith("/research/"))
  ) {
    return "tech_report";
  }
  return "blog";
}

export function canonicalize(rawInput: string): Canonical {
  let raw = rawInput.trim();
  if (raw === "") {
    throw CoreError.invalid("URL is empty");
  }
  if (new TextEncoder().encode(raw).length > 4096) {
    throw CoreError.invalid("URL is longer than 4096 characters");
  }
  if (!raw.includes("://") && !raw.includes(":")) {
    raw = `https://${raw}`;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch (error) {
    throw CoreError.invalid(errorMessage(error));
  }
  const scheme = url.protocol.replace(/:$/u, "");
  if (scheme !== "http" && scheme !== "https") {
    throw CoreError.invalid(`scheme ${JSON.stringify(scheme)} is not supported`);
  }
  if (url.hostname === "") {
    throw CoreError.invalid("URL has no host");
  }
  if (url.username !== "" || url.password !== "") {
    throw CoreError.invalid("URL carries credentials");
  }
  url.hash = "";
  const host = normalizeHost(url.hostname);
  const hostForUrl = `${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}${url.port !== "" ? `:${url.port}` : ""}`;
  const path = normalizePath(url.pathname);
  const pairs: { key: string; value: string }[] = [];
  for (const [key, value] of url.searchParams.entries()) {
    if (TRACKING_PARAMS.has(key)) continue;
    if (key.startsWith("utm_")) continue;
    if (host === "x.com" && (key === "s" || key === "t")) continue;
    pairs.push({ key, value });
  }
  pairs.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const query = pairs
    .map((pair) => `${encodeFormComponent(pair.key)}=${encodeFormComponent(pair.value)}`)
    .join("&");
  const base = `${url.protocol}//${hostForUrl}${path}${query !== "" ? `?${query}` : ""}`;
  const aliases: string[] = [base];
  if (path !== "/") {
    aliases.push(path.endsWith("/") ? base.replace(/\/+$/u, "") : `${base}/`);
  }
  if (host === "x.com") {
    aliases.push(base.replace("https://x.com/", "https://twitter.com/"));
    aliases.push(base.replace("https://x.com/", "https://www.twitter.com/"));
  }
  let canonicalUrl = base;
  if (host === "arxiv.org") {
    const arxiv = arxivId(path);
    if (arxiv) {
      canonicalUrl = `https://arxiv.org/abs/${arxiv.id}`;
      aliases.push(
        canonicalUrl,
        `https://arxiv.org/pdf/${arxiv.id}`,
        `https://arxiv.org/abs/${arxiv.id}${arxiv.version}`,
        `https://arxiv.org/pdf/${arxiv.id}${arxiv.version}`,
      );
    }
  }
  const sortedAliases = [...new Set(aliases)].sort();
  return {
    url: canonicalUrl,
    fetchUrl: base,
    aliases: sortedAliases,
    contentType: inferType(host, path),
    source: displayHost(host),
  };
}

export type Fetched = {
  bytes: Uint8Array;
  finalUrl: string;
  mediaType: string;
};

export type Fetcher = (url: string, userAgent: string) => Promise<Fetched>;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function cancelBody(body: unknown): Promise<void> {
  try {
    const cancel = (body as { cancel?: unknown } | null)?.cancel;
    if (typeof cancel === "function") {
      await (cancel as () => Promise<void>).call(body);
    }
  } catch {
    // The response is being discarded either way.
  }
}

export async function fetchDefault(
  url: string,
  userAgent: string,
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<Fetched> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const timedOut = (): CoreError =>
    new CoreError("fetch_failed", `fetch timed out after ${timeoutMs} ms`);
  let currentUrl = url;
  try {
    for (let redirects = 0; ; redirects++) {
      let response: Response;
      try {
        response = await fetch(currentUrl, {
          headers: { "user-agent": userAgent },
          signal: controller.signal,
          redirect: "manual",
        });
      } catch (error) {
        if (controller.signal.aborted) throw timedOut();
        throw new CoreError("fetch_failed", errorMessage(error));
      }
      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        if (location !== null && location !== "") {
          if (redirects >= MAX_REDIRECTS) {
            await cancelBody(response.body);
            throw new CoreError(
              "too_many_redirects",
              `source redirected more than ${MAX_REDIRECTS} times`,
            );
          }
          await cancelBody(response.body);
          try {
            currentUrl = new URL(location, currentUrl).toString();
          } catch (error) {
            throw new CoreError("fetch_failed", `invalid redirect: ${errorMessage(error)}`);
          }
          continue;
        }
      }
      if (!response.ok) {
        const suffix = response.statusText !== "" ? ` ${response.statusText}` : "";
        throw new CoreError("http_status", `source returned HTTP ${response.status}${suffix}`);
      }
      const declaredLength = Number(response.headers.get("content-length"));
      if (Number.isFinite(declaredLength) && declaredLength > MAX_CAPTURE_BYTES) {
        await cancelBody(response.body);
        throw new CoreError("too_large", `source exceeds ${MAX_CAPTURE_BYTES} bytes`);
      }
      const mediaType = (response.headers.get("content-type") ?? "")
        .split(";")[0]
        .trim();
      let bytes: Uint8Array;
      const body = response.body;
      if (body !== null && typeof body.getReader === "function") {
        const reader = body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value as Uint8Array);
              total += (value as Uint8Array).length;
              if (total > MAX_CAPTURE_BYTES) {
                await reader.cancel().catch(() => undefined);
                throw new CoreError("too_large", `source exceeds ${MAX_CAPTURE_BYTES} bytes`);
              }
            }
          }
        } catch (error) {
          if (error instanceof CoreError) throw error;
          if (controller.signal.aborted) throw timedOut();
          throw new CoreError("read_failed", errorMessage(error));
        }
        bytes = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
      } else {
        try {
          bytes = new Uint8Array(await response.arrayBuffer());
        } catch (error) {
          if (controller.signal.aborted) throw timedOut();
          throw new CoreError("read_failed", errorMessage(error));
        }
        if (bytes.length > MAX_CAPTURE_BYTES) {
          throw new CoreError("too_large", `source exceeds ${MAX_CAPTURE_BYTES} bytes`);
        }
      }
      return { bytes, finalUrl: response.url !== "" ? response.url : currentUrl, mediaType };
    }
  } finally {
    clearTimeout(timer);
  }
}
