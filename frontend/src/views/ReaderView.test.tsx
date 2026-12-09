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
  completion: "",
  progressBps: 0,
  archived: false,
  shortlisted: false,
  extractionState: "succeeded",
  readable: true,
  canRetry: false,
  readingMinutes: 2,
  relationPinned: 0,
  relationSuggested: 0,
  acquiredAt: "2026-02-03T04:05:06Z",
  versionId: "cv_1",
  versionOrdinal: 1,
};

function page(blocks: ReaderPage["blocks"]): ReaderPage {
  return { item, blocks, hasMore: false };
}

// Fixtures written before D1 keep the paragraph behavior of legacy blocks.
function legacyBlock(block: Omit<ReaderPage["blocks"][number], "kind">): ReaderPage["blocks"][number] {
  return { ...block, kind: "paragraph" };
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
      busy={false}
      onShortlist={() => {}}
      onArchive={() => {}}
      onProgress={() => {}}
      onFinish={() => {}}
      onReopen={() => {}}
      tags={[]}
      assignments={[]}
      onAssignTag={() => {}}
      onRemoveTag={() => {}}
      onManageTags={() => {}}
      notes={[]}
      onCreateNote={async () => {}}
      onUpdateNote={async () => ({})}
      onNoteRevisions={async () => []}
      selections={[]}
      onSaveSelection={async () => ({
        resource: "rs_1",
        kind: "passage",
        contentId: "ci_1",
        versionId: "cv_1",
        blockId: "tb_1",
        quote: "text",
        startChar: 0,
        endChar: 4,
        createdAt: "2026-02-03T04:05:06Z",
      })}
      onAssignSelectionTag={async () => {}}
      onNoteFromSelection={async () => ({
        note: {
          id: "nt_1",
          resource: "rs_1",
          title: "Note",
          markdown: "Note",
          revision: 1,
          createdAt: "2026-02-03T04:05:06Z",
          updatedAt: "2026-02-03T04:05:06Z",
          sources: [],
        },
        selection: {
          resource: "rs_1",
          kind: "passage",
          contentId: "ci_1",
          versionId: "cv_1",
          blockId: "tb_1",
          quote: "text",
          startChar: 0,
          endChar: 4,
          createdAt: "2026-02-03T04:05:06Z",
        },
      })}
      relations={[]}
      relationTargets={[]}
      onCreateRelation={async () => ({
        id: "rl_1",
        type: "related",
        rationale: "",
        evidence: "",
        origin: "human",
        status: "suggested",
        fromId: "ci_1",
        toId: "ci_2",
        fromQuotes: [],
        toQuotes: [],
        createdAt: "2026-02-03T04:05:06Z",
        updatedAt: "2026-02-03T04:05:06Z",
      })}
      onOpenItem={() => {}}
      onPinRelation={() => {}}
      onDismissRelation={() => {}}
      onOpenRelationCitation={() => {}}
      onOpenSource={() => {}}
      onAskAgent={() => {}}
      focusRange={null}
    />,
  );
}

describe("ReaderView", () => {
  it("does not render a page marker for HTML blocks", () => {
    const html = render(page([legacyBlock({ id: "tb_1", anchor: "html-0000", startChar: 0, endChar: 14, text: "One paragraph." })]));
    expect(html).toContain("One paragraph.");
    expect(html).not.toContain("Page ");
    expect(html).not.toContain(">0<");
  });

  it("renders one marker per PDF page", () => {
    const html = render(
      page([
        legacyBlock({ id: "tb_1", anchor: "pdf-0000", page: 3, startChar: 0, endChar: 15, text: "First PDF page." }),
        legacyBlock({ id: "tb_2", anchor: "pdf-0001", page: 3, startChar: 15, endChar: 32, text: "Still page three." }),
        legacyBlock({ id: "tb_3", anchor: "pdf-0002", page: 4, startChar: 32, endChar: 42, text: "Next page." }),
      ]),
    );
    expect(html.match(/>Page 3</g)).toHaveLength(1);
    expect(html).toContain("Page 4");
  });

  it("renders semantic block kinds with the same text and citation handles", () => {
    const html = render(page([
      { id: "h", anchor: "h", startChar: 0, endChar: 8, text: "A heading", kind: "heading" },
      { id: "q", anchor: "q", startChar: 9, endChar: 17, text: "A quote", kind: "quote" },
      { id: "c", anchor: "c", startChar: 18, endChar: 25, text: "code();", kind: "code" },
      { id: "l", anchor: "l", startChar: 26, endChar: 32, text: "A item", kind: "list_item" },
    ]));
    expect(html).toContain("<h2 class=\"reader-heading\" data-block-id=\"h\"");
    expect(html).toContain("<blockquote class=\"reader-quote\" data-block-id=\"q\"");
    expect(html).toContain("<pre class=\"reader-code\" data-block-id=\"c\"");
    expect(html).toContain("<li class=\"reader-list-item\" data-block-id=\"l\"");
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

