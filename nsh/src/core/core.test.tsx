import { expect, test } from "nsh/test";
import { readFile } from "fs/promises";
import { sha256TextHex } from "./hash";
import {
  blockAnchor,
  buildText,
  canonicalize,
  checkQuality,
  extractHtml,
  extractPdf,
  sanitize,
  splitParagraphs,
} from "./ingest";
import { validateLibraryState } from "./store";
import { makeSyntheticPdf, SAMPLE_HTML } from "./test-fixtures";
import {
  CoreError,
  emptyLibraryState,
  newContentId,
  newRuneRange,
  newVersionId,
  parseContentId,
  runeCount,
  sliceRuneArray,
  sliceRunes,
  type ContentItem,
  type ContentVersion,
  type LibraryStateV1,
} from "./types";

const FIXED_NOW = 1_700_000_000_000;

test("sha256 matches published vectors", () => {
  expect(sha256TextHex("")).toBe(
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
  expect(sha256TextHex("abc")).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("rune ranges use unicode scalar values", () => {
  const text = "A🙂中文Z";
  expect(sliceRunes(text, 1, 4)).toBe("🙂中文");
  expect(() => newRuneRange(2, 2)).toThrow("range end must be after its start");
  expect(() => sliceRunes(text, 0, 6)).toThrow("outside text length 5");
  expect(() => sliceRuneArray(["a", "b"], -1, 1)).toThrow("non-negative integer");
  expect(() => sliceRuneArray(["a", "b"], 2, 1)).toThrow("end is before its start");
  expect(() => sliceRuneArray(["a", "b"], 0.5, 1)).toThrow("non-negative integer");
  expect(() => sliceRuneArray(["a", "b"], 0, 3)).toThrow("outside text length 2");
  expect(sliceRuneArray(["a", "b"], 1, 1)).toBe("");
  expect(runeCount(text)).toBe(5);
});

test("ids keep legacy prefixes and shape", () => {
  const id = newContentId();
  expect(id.length).toBe(29);
  expect(id.startsWith("ci_")).toBe(true);
  expect(parseContentId(id)).toBe(id);
  expect(newVersionId().startsWith("cv_")).toBe(true);
  expect(() => parseContentId("wrong")).toThrow(
    "ContentId must start with ci_",
  );
  expect(() => parseContentId("ci_")).toThrow("must start with");
});

test("sanitization and block anchors match the legacy shape", () => {
  const clean = sanitize("  A\u00a0B\r\n\r\n\r\nC\u0002D  ");
  expect(clean).toBe("A B\n\nC-D");
  const paragraphs = splitParagraphs(clean);
  expect(paragraphs.length).toBe(2);
  expect(buildText(paragraphs)).toBe("A B\n\nC-D");
  expect(blockAnchor("html", 0, "A B")).toMatch(/^html-0000-[0-9a-f]{8}$/);
});

test("canonical urls remove tracking and add aliases", () => {
  const canonical = canonicalize(
    "https://www.x.com/user/status/42/?utm_source=x&s=20&t=abc",
  );
  expect(canonical.url).toBe("https://x.com/user/status/42");
  expect(canonical.contentType).toBe("x_post");
  expect(canonical.aliases).toContain("https://twitter.com/user/status/42");

  const arxiv = canonicalize("https://arxiv.org/pdf/1706.03762v5");
  expect(arxiv.url).toBe("https://arxiv.org/abs/1706.03762");
  expect(arxiv.aliases).toContain("https://arxiv.org/pdf/1706.03762v5");
  expect(arxiv.aliases).toContain("https://arxiv.org/abs/1706.03762v5");

  expect(() => canonicalize("ftp://example.com/x")).toThrow("not supported");
  expect(() => canonicalize("https://user:pass@example.com/x")).toThrow(
    "credentials",
  );
  expect(() => canonicalize("   ")).toThrow("URL is empty");
});

test("quality rejects short documents", () => {
  expect(() => checkQuality("too short", "blog")).toThrow("missing_body");
});

test("html extraction matches the legacy text, blocks, and anchors", () => {
  const document = extractHtml(
    new TextEncoder().encode(SAMPLE_HTML),
    "https://example.invalid/probe/article",
    "blog",
    FIXED_NOW,
  );
  expect(document.title).toBe("Mode Probe Article");
  expect(runeCount(document.text)).toBe(1411);
  expect(document.paragraphs.length).toBe(3);
  const expected: [number, number, string][] = [
    [0, 500, "html-0000-8ef984c5"],
    [502, 976, "html-0001-b9771057"],
    [978, 1411, "html-0002-a098e6bf"],
  ];
  let offset = 0;
  document.paragraphs.forEach((paragraph, index) => {
    const end = offset + runeCount(paragraph.text);
    expect([offset, end]).toEqual([expected[index][0], expected[index][1]]);
    expect(blockAnchor("html", index, paragraph.text)).toBe(expected[index][2]);
    expect(paragraph.kind).toBe("paragraph");
    expect(paragraph.page).toBeNull();
    offset = end + 2;
  });
  expect(buildText(document.paragraphs)).toBe(document.text);
});

test("pdf extraction reads a generated two-page document", async () => {
  const document = await extractPdf(
    makeSyntheticPdf(),
    "paper",
    "",
    FIXED_NOW,
  );
  expect(document.paragraphs.length).toBe(2);
  expect(document.paragraphs[0].page).toBe(1);
  expect(document.paragraphs[1].page).toBe(2);
  expect(document.text).toContain("Mode probe PDF page one marker");
  expect(document.text).toContain("Mode probe PDF page two marker");
  expect(runeCount(document.text)).toBeGreaterThanOrEqual(200);
  expect(blockAnchor("pdf", 0, document.paragraphs[0].text)).toMatch(
    /^pdf-0000-[0-9a-f]{8}$/,
  );
});

test("pdf extraction matches the measured fixture when provided", async () => {
  const fixture = process.env.MAX_PDF_FIXTURE;
  if (fixture === undefined || fixture === "") {
    throw new Error(
      "MAX_PDF_FIXTURE must be set to the measured PDF fixture; PDF parity does not skip",
    );
  }
  const bytes = await readFile(fixture);
  const document = await extractPdf(bytes, "paper", "", FIXED_NOW);
  expect(runeCount(document.text)).toBe(7359);
  expect(document.paragraphs.length).toBe(1);
  expect(document.paragraphs[0].page).toBe(1);
  expect(blockAnchor("pdf", 0, document.paragraphs[0].text)).toBe(
    "pdf-0000-56c36e93",
  );
});

const VALIDATOR_ITEM_ID = "ci_validator0123456789ab";
const VALIDATOR_VERSION_ID = "cv_validator0123456789ab";
const VALIDATOR_BLOCK_ID = "tb_validator0123456789ab";
const VALIDATOR_NOTE_ID = "nt_validator0123456789ab";

function validatorItem(): ContentItem {
  return {
    id: VALIDATOR_ITEM_ID,
    title: "Validator fixture",
    author: "",
    source: "example.com",
    canonicalUrl: "https://example.com/validator",
    contentType: "blog",
    currentVersionId: VALIDATOR_VERSION_ID,
    readingState: "unread",
    completionKind: "",
    progressBps: 0,
    acquiredAtMs: FIXED_NOW,
    updatedAtMs: FIXED_NOW,
    lastOpenedAtMs: null,
    completedAtMs: null,
    archivedAtMs: null,
    shortlistedAtMs: null,
    triagedAtMs: null,
    plannedForMs: null,
  };
}

function succeededVersion(): ContentVersion {
  return {
    id: VALIDATOR_VERSION_ID,
    contentId: VALIDATOR_ITEM_ID,
    ordinal: 1,
    state: "succeeded",
    originalHash: sha256TextHex("original"),
    originalSize: 8,
    originalMediaType: "text/html",
    normalizedHash: sha256TextHex("normalized text"),
    normalizedSize: 15,
    normalizedMediaType: "text/plain",
    parser: "fixture",
    sanitizer: "nfc-text/v1",
    retrieval: "{}",
    aliases: ["https://example.com/validator"],
    createdAtMs: FIXED_NOW,
    finalizedAtMs: FIXED_NOW,
  };
}

function failedVersion(overrides: Partial<ContentVersion>): ContentVersion {
  return {
    id: "cv_validatorfailed0123456",
    contentId: VALIDATOR_ITEM_ID,
    ordinal: 2,
    state: "failed",
    originalHash: "",
    originalSize: 0,
    originalMediaType: "",
    normalizedHash: "",
    normalizedSize: 0,
    normalizedMediaType: "",
    parser: "none",
    sanitizer: "nfc-text/v1",
    retrieval: "{}",
    aliases: [],
    createdAtMs: FIXED_NOW,
    finalizedAtMs: FIXED_NOW,
    failureCode: "restricted",
    failureMessage: "the source shows an access restriction",
    ...overrides,
  };
}

function validatorState(): LibraryStateV1 {
  const state = emptyLibraryState();
  state.generation = 1;
  state.items.push(validatorItem());
  state.versions.push(succeededVersion());
  return state;
}

test("validator accepts empty hashes only on non-succeeded versions", () => {
  const bothEmpty = validatorState();
  bothEmpty.versions.push(failedVersion({}));
  expect(() => validateLibraryState(bothEmpty)).not.toThrow();

  const originalOnly = validatorState();
  originalOnly.versions.push(
    failedVersion({
      originalHash: sha256TextHex("fetched"),
      originalSize: 7,
      originalMediaType: "text/html",
    }),
  );
  expect(() => validateLibraryState(originalOnly)).not.toThrow();

  const succeededEmpty = validatorState();
  succeededEmpty.versions[0] = {
    ...succeededVersion(),
    normalizedHash: "",
    normalizedSize: 0,
  };
  expect(() => validateLibraryState(succeededEmpty)).toThrow(
    "normalizedHash is not a sha256 hash",
  );

  const emptyWithSize = validatorState();
  emptyWithSize.versions.push(failedVersion({ normalizedSize: 5 }));
  expect(() => validateLibraryState(emptyWithSize)).toThrow(
    "normalizedHash is empty but normalizedSize is 5",
  );
});

test("validator accepts non-anchor note links beside anchor links", () => {
  const state = validatorState();
  state.blocks.push({
    id: VALIDATOR_BLOCK_ID,
    versionId: VALIDATOR_VERSION_ID,
    contentId: VALIDATOR_ITEM_ID,
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: 11,
    page: null,
    anchor: "html-0000-0123abcd",
  });
  state.notes.push({
    id: VALIDATOR_NOTE_ID,
    resourceId: "rs_validator0123456789ab",
    contentId: VALIDATOR_ITEM_ID,
    title: "Note",
    markdown: "Body",
    revision: 1,
    createdAtMs: FIXED_NOW,
    updatedAtMs: FIXED_NOW,
  });
  state.noteLinks.push(
    {
      noteId: VALIDATOR_NOTE_ID,
      resourceId: "rs_validatorpassage01234",
      kind: "passage",
      contentId: VALIDATOR_ITEM_ID,
      versionId: VALIDATOR_VERSION_ID,
      blockId: VALIDATOR_BLOCK_ID,
      quote: "hello",
      startRune: 0,
      endRune: 5,
      page: null,
      createdAtMs: FIXED_NOW,
    },
    {
      noteId: VALIDATOR_NOTE_ID,
      resourceId: VALIDATOR_ITEM_ID,
      kind: "content_item",
      contentId: "",
      versionId: "",
      blockId: "",
      quote: "",
      startRune: 0,
      endRune: 0,
      page: null,
      createdAtMs: FIXED_NOW,
    },
  );
  expect(() => validateLibraryState(state)).not.toThrow();

  const rangedContentLink = JSON.parse(JSON.stringify(state)) as LibraryStateV1;
  rangedContentLink.noteLinks[1].startRune = 3;
  rangedContentLink.noteLinks[1].endRune = 4;
  expect(() => validateLibraryState(rangedContentLink)).toThrow("non-zero range");

  const missingBlock = JSON.parse(JSON.stringify(state)) as LibraryStateV1;
  missingBlock.noteLinks[0].blockId = "tb_missing0123456789ab";
  expect(() => validateLibraryState(missingBlock)).toThrow("missing block");
});

test("core errors carry stable codes", () => {
  const error = CoreError.invalid("bad range");
  expect(error.code).toBe("invalid");
  expect(error.message).toBe("invalid: bad range");
});
