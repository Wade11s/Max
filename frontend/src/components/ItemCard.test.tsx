import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Item } from "../mygo";
import { ItemCard } from "./ItemCard";
import { ReadingRow } from "./ReadingRow";

const item: Item = {
  id: "ci_1",
  type: "paper",
  title: "Local-first software & you",
  author: "Martin Kleppmann",
  source: "arXiv",
  canonicalUrl: "https://arxiv.org/abs/1806.10254",
  readingState: "unread",
  completion: "",
  progressBps: 0,
  archived: false,
  shortlisted: false,
  extractionState: "succeeded",
  readable: true,
  canRetry: false,
  readingMinutes: 42,
  relationPinned: 0,
  relationSuggested: 0,
  acquiredAt: "2026-02-03T04:05:06Z",
  versionId: "cv_1",
  versionOrdinal: 1,
};

const failed: Item = {
  ...item,
  id: "ci_2",
  extractionState: "failed",
  failureCode: "missing_body",
  failureMessage: "no article body",
  readable: false,
  canRetry: true,
  readingMinutes: 0,
  relationPinned: 0,
  relationSuggested: 0,
};

describe("item presentation", () => {
  it("renders one card with its canonical metadata", () => {
    const html = renderToStaticMarkup(
      <ItemCard item={item} onOpen={() => {}} onSelect={() => {}} selected={false} />,
    );
    expect(html).toContain("Local-first software &amp; you");
    expect(html).toContain("Paper");
    expect(html).toContain("42 min read");
    expect(html).toContain("arXiv");
  });

  it("renders extraction failure without knowledge", () => {
    const html = renderToStaticMarkup(
      <ItemCard item={failed} onOpen={() => {}} onSelect={() => {}} selected />,
    );
    expect(html).toContain("Extraction failed");
    expect(html).not.toContain("42 min read");
  });

  it("renders a reading row and labels its state", () => {
    const html = renderToStaticMarkup(
      <ReadingRow item={failed} onOpen={() => {}} onSelect={() => {}} selected={false} />,
    );
    expect(html).toContain("Local-first software &amp; you");
    expect(html).toContain("Extraction failed");
    expect(html).toContain("Read");
  });
});
