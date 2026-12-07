import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Item, ReaderPage } from "../mygo";
import { ReaderView } from "./ReaderView";

const item: Item = {
  id: "ci_1",
  type: "blog",
  title: "A quiet page",
  author: "Ada Reader",
  source: "Local Notes",
  canonicalUrl: "https://example.com/a",
  readingState: "unread",
  extractionState: "succeeded",
  readable: true,
  canRetry: false,
  readingMinutes: 2,
  acquiredAt: "2026-02-03T04:05:06Z",
  versionId: "cv_1",
  versionOrdinal: 1,
};

function page(blocks: ReaderPage["blocks"]): ReaderPage {
  return { item, blocks, hasMore: false };
}

function render(reader: ReaderPage) {
  return renderToStaticMarkup(
    <ReaderView
      reader={reader}
      loading={false}
      onBack={() => {}}
      onRetry={() => {}}
      onLoadMore={() => {}}
      retrying={false}
    />,
  );
}

describe("ReaderView", () => {
  it("does not render a page marker for HTML blocks", () => {
    const html = render(page([{ id: "tb_1", anchor: "html-0000", text: "One paragraph." }]));
    expect(html).toContain("One paragraph.");
    expect(html).not.toContain("Page ");
    expect(html).not.toContain(">0<");
  });

  it("renders one marker per PDF page", () => {
    const html = render(
      page([
        { id: "tb_1", anchor: "pdf-0000", page: 3, text: "First PDF page." },
        { id: "tb_2", anchor: "pdf-0001", page: 3, text: "Still page three." },
        { id: "tb_3", anchor: "pdf-0002", page: 4, text: "Next page." },
      ]),
    );
    expect(html.match(/>Page 3</g)).toHaveLength(1);
    expect(html).toContain("Page 4");
  });

  it("shows extraction failure without body text", () => {
    const failed = {
      ...item,
      extractionState: "failed",
      failureCode: "restricted",
      failureMessage: "HTTP 403",
      readable: false,
      canRetry: true,
    };
    const html = render({ item: failed, blocks: [], hasMore: false });
    expect(html).toContain("Extraction failed");
    expect(html).toContain("restricted");
    expect(html).toContain("Retry extraction");
  });
});
