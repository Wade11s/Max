// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item, Note, Relation, TimelineView as TimelineData, TodayView as TodayData } from "../mygo";
import { DetailPanel } from "../components/DetailPanel";
import { NotesPanel } from "../components/NotesPanel";
import { TagChips } from "../components/TagChips";
import { TagManager } from "../components/TagManager";
import { ReadingControls } from "../components/ReadingControls";
import { ReaderView } from "./ReaderView";
import { TimelineView } from "./TimelineView";
import { TodayView } from "./TodayView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item: Item = {
  id: "ci_1",
  type: "paper",
  title: "Local-first software",
  author: "Martin Kleppmann",
  source: "arXiv",
  canonicalUrl: "https://arxiv.org/abs/1806.10254",
  readingState: "reading",
  completion: "",
  progressBps: 0,
  archived: false,
  shortlisted: true,
  extractionState: "succeeded",
  readable: true,
  canRetry: false,
  readingMinutes: 42,
  relationPinned: 0,
  relationSuggested: 0,
  acquiredAt: "2026-02-09T09:00:00Z",
  versionId: "cv_1",
  versionOrdinal: 1,
};

const second: Item = { ...item, id: "ci_2", title: "Shortlisted paper" };

const today: TodayData = {
  recommendations: [],
  entries: [
    { item, source: "continue" },
    { item: second, source: "shortlist" },
  ],
  hidden: [],
  totalMinutes: 84,
  staleDays: 30,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute("open", "");
        this.setAttribute("aria-modal", "true");
      },
    });
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(node: React.ReactNode) {
  act(() => root.render(node));
  return container;
}

function pressEnter(node: Element) {
  act(() => {
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

describe("real DOM regressions", () => {
  it("opens Today only when Enter lands on the row itself", () => {
    const onOpen = vi.fn();
    const view = render(
      <TodayView
        today={today}
        review={null}
        loading={false}
        busy={false}
        onOpen={onOpen}
        onSelect={() => {}}
        selectedId={null}
        onMove={() => {}}
        onHide={() => {}}
        onUnhide={() => {}}
        onShortlist={() => {}}
        onStaleDays={() => {}}
        onDismissRecommendation={() => {}}
        onCapture={() => {}}
      />,
    );
    const row = view.querySelector(".today-row[data-item-id='ci_1']");
    if (!row) throw new Error("row missing");
    for (const action of ["today-shortlist", "hide-today", "today-open"]) {
      const nested = row.querySelector(`[data-action='${action}']`);
      if (!nested) throw new Error(`nested ${action} missing`);
      pressEnter(nested);
    }
    expect(onOpen).not.toHaveBeenCalled();
    expect(row.getAttribute("role")).toBeNull();
    const title = row.querySelector("[data-action='select-item']");
    if (!title) throw new Error("title control missing");
    pressEnter(title);
    expect(onOpen).toHaveBeenCalledWith("ci_1");
  });

  it("focuses the first tag field and closes the tag manager on Escape", () => {
    const onClose = vi.fn();
    render(
      <TagManager
        tags={[]}
        merges={[]}
        proposals={[]}
        busy={false}
        onClose={onClose}
        onCreate={() => {}}
        onRename={() => {}}
        onPin={() => {}}
        onMerge={() => {}}
        onUndo={() => {}}
        onDelete={() => {}}
        onConfirmProposal={() => {}}
      />,
    );
    const input = container.querySelector("[aria-label='New tag name']");
    if (!input) throw new Error("tag input missing");
    expect(document.activeElement).toBe(input);
    const dialog = container.querySelector("dialog")!;
    expect(dialog.hasAttribute("open")).toBe(true);
    act(() => {
      dialog.dispatchEvent(new Event("cancel", { bubbles: false, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("returns focus to the trigger when the tag manager closes", () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Manage tags";
    document.body.append(trigger);
    trigger.focus();
    const manager = (
      <TagManager
        tags={[]}
        merges={[]}
        proposals={[]}
        busy={false}
        onClose={() => {}}
        onCreate={() => {}}
        onRename={() => {}}
        onPin={() => {}}
        onMerge={() => {}}
        onUndo={() => {}}
        onDelete={() => {}}
        onConfirmProposal={() => {}}
      />
    );
    render(manager);
    expect(document.activeElement).not.toBe(trigger);
    render(null);
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("moves focus to Reopen after Finish, and back to Finish read after Reopen", () => {
    const controls = (state: Item) => (
      <ReadingControls
        item={state}
        busy={false}
        onShortlist={() => {}}
        onArchive={() => {}}
        onProgress={() => {}}
        onFinish={() => {}}
        onReopen={() => {}}
      />
    );
    render(controls(item));
    const finish = container.querySelector<HTMLButtonElement>("[data-action='finish-read']");
    if (!finish) throw new Error("finish missing");
    finish.focus();
    act(() => finish.click());
    render(controls({ ...item, readingState: "finished", completion: "read" }));
    expect(document.activeElement?.getAttribute("data-action")).toBe("reopen");
    act(() => (document.activeElement as HTMLButtonElement).click());
    render(controls(item));
    expect(document.activeElement?.getAttribute("data-action")).toBe("finish-read");
  });

  it("keeps a global Notes empty state and opens a note passage source", () => {
    const onOpenSource = vi.fn();
    render(
      <NotesPanel
        notes={[]}
        busy={false}
        onCreate={async () => {}}
        onUpdate={async () => ({})}
        onRevisions={async () => []}
        onOpenSource={onOpenSource}
        emptyMessage="No notes yet. Write the first one below."
      />,
    );
    expect(container.textContent).toContain("No notes yet. Write the first one below.");
    expect(container.textContent).not.toContain("No notes on this item yet");

    const note: Note = {
      id: "nt_1",
      resource: "rs_note",
      contentId: "ci_1",
      title: "Retry note",
      markdown: "> quote",
      revision: 1,
      createdAt: "2026-02-10T10:00:00Z",
      updatedAt: "2026-02-10T10:00:00Z",
      sources: [
        {
          kind: "passage",
          resource: "rs_passage",
          contentId: "ci_1",
          versionId: "cv_1",
          blockId: "tb_9",
          quote: "Retry creates a new immutable attempt",
          startChar: 4,
          endChar: 9,
          createdAt: "2026-02-10T10:00:00Z",
        },
        { kind: "content", resource: "ci_1", contentId: "ci_1", createdAt: "2026-02-10T10:00:00Z" },
      ],
    };
    render(
      <NotesPanel
        notes={[note]}
        busy={false}
        onCreate={async () => {}}
        onUpdate={async () => ({})}
        onRevisions={async () => []}
        onOpenSource={onOpenSource}
      />,
    );
    const noteButton = container.querySelector(".note-item[data-note-id='nt_1']");
    if (!noteButton) throw new Error("note button missing");
    act(() => noteButton.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const passageAction = container.querySelector("[data-action='open-source-passage']");
    if (!passageAction) throw new Error("passage action missing");
    expect(passageAction.textContent).toContain("Open passage");
    act(() => passageAction.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onOpenSource).toHaveBeenCalledWith("ci_1", "tb_9");
  });

  it("opens a relation target from the reader with a real button", () => {
    const onOpenItem = vi.fn();
    const relation: Relation = {
      id: "rl_1",
      type: "extends",
      rationale: "One builds on the other.",
      evidence: "quote",
      origin: "human",
      status: "suggested",
      fromId: "ci_1",
      toId: "ci_2",
      fromTitle: "Local-first software",
      toTitle: "Shortlisted paper",
      fromQuotes: [],
      toQuotes: [],
      createdAt: "2026-02-03T04:05:06Z",
      updatedAt: "2026-02-03T04:05:06Z",
    };
    render(
      <ReaderView
        reader={{ item, blocks: [], hasMore: false }}
        loading={false}
        busy={false}
        onBack={() => {}}
        onRetry={() => {}}
        onLoadMore={() => {}}
        retrying={false}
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
        relations={[relation]}
        relationTargets={[]}
        onCreateRelation={async () => relation}
        onOpenItem={onOpenItem}
        onPinRelation={() => {}}
        onDismissRelation={() => {}}
        onOpenRelationCitation={() => {}}
        onOpenSource={() => {}}
        onAskAgent={() => {}}
        focusRange={null}
      />,
    );
    const target = container.querySelector("[data-action='open-relation-target']");
    if (!target) throw new Error("relation target missing");
    expect(target.tagName).toBe("BUTTON");
    expect(target.textContent).toContain("Shortlisted paper");
    // A native button activates on Enter and Space; the browser owns that
    // behavior, so this asserts the semantic element and the click path.
    act(() => (target as HTMLButtonElement).click());
    expect(onOpenItem).toHaveBeenCalledWith("ci_2");
  });

  it("marks the exact cited quote inside its block", () => {
    render(
      <ReaderView
        reader={{ item, blocks: [{ id: "tb_1", anchor: "html-0000", startChar: 0, endChar: 49, text: "The harbor opened at dawn. The ferry left at six.", kind: "paragraph" }], hasMore: false }}
        loading={false}
        busy={false}
        onBack={() => {}}
        onRetry={() => {}}
        onLoadMore={() => {}}
        retrying={false}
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
        focusRange={{ blockId: "tb_1", start: 27, end: 49 }}
      />,
    );
    const mark = container.querySelector("mark[data-cited-quote='true']");
    if (!mark) throw new Error("cited quote is not marked");
    expect(mark.textContent).toBe("The ferry left at six.");
    expect(container.querySelector("[data-cited='true']")).not.toBeNull();
  });

  it("expands a collapsed run of empty Timeline weeks", () => {
    const timeline: TimelineData = {
      mode: "acquisition",
      from: "2026-02-09T00:00:00Z",
      to: "2026-02-16T00:00:00Z",
      weeks: [
        { start: "2026-02-09T00:00:00Z", saved: 1, remaining: 1, days: [{ day: "2026-02-09T00:00:00Z", saved: 1, remaining: 1, entries: [{ item, day: "2026-02-09T00:00:00Z" }] }] },
        { start: "2026-02-02T00:00:00Z", saved: 0, remaining: 0, days: [] },
        { start: "2026-01-26T00:00:00Z", saved: 0, remaining: 0, days: [] },
      ],
      completion: [],
      hasMore: false,
    };
    render(
      <TimelineView
        timeline={timeline}
        mode="acquisition"
        weeks={4}
        loading={false}
        onMode={() => {}}
        onWeeks={() => {}}
        onLoadMore={() => {}}
        onOpen={() => {}}
        onSelect={() => {}}
        selectedId={null}
        onCapture={() => {}}
      />,
    );
    const toggle = container.querySelector<HTMLButtonElement>("[data-empty-run-toggle]");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelectorAll("[data-empty-week]")).toHaveLength(0);
    act(() => toggle?.click());
    expect(container.querySelectorAll("[data-empty-week]")).toHaveLength(2);
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
  });

  it("renders every acquisition entry and no acquisition Load more", () => {
    const entries = Array.from({ length: 130 }, (_, index) => ({
      item: { ...item, id: `ci_${index}`, title: `Item ${index}` },
      day: "2026-02-09T00:00:00Z",
    }));
    const timeline: TimelineData = {
      mode: "acquisition",
      from: "2026-02-09T00:00:00Z",
      to: "2026-02-16T00:00:00Z",
      weeks: [
        {
          start: "2026-02-09T00:00:00Z",
          saved: 130,
          remaining: 130,
          days: [
            {
              day: "2026-02-09T00:00:00Z",
              saved: 130,
              remaining: 130,
              entries,
            },
          ],
        },
      ],
      completion: [],
      hasMore: true,
    };
    render(
      <TimelineView
        timeline={timeline}
        mode="acquisition"
        weeks={4}
        loading={false}
        onMode={() => {}}
        onWeeks={() => {}}
        onLoadMore={() => {}}
        onOpen={() => {}}
        onSelect={() => {}}
        selectedId={null}
        onCapture={() => {}}
      />,
    );
    expect(container.querySelectorAll(".timeline-day .timeline-item")).toHaveLength(130);
    expect(container.textContent).toContain("130 saved · 130 remaining");
    expect(container.textContent).not.toContain("Load more");
  });
});

describe("DetailPanel related reading", () => {
  const base = {
    item,
    tags: [],
    assignments: [],
    busy: false,
    onOpen: () => {},
    onRetry: () => {},
    retrying: false,
    onShortlist: () => {},
    onArchive: () => {},
    onProgress: () => {},
    onFinish: () => {},
    onReopen: () => {},
    onAssignTag: () => {},
    onRemoveTag: () => {},
    onManageTags: () => {},
    onOpenAgent: () => {},
    onOpenRelation: () => {},
    onPinRelation: () => {},
    onDismissRelation: () => {},
    onOpenRelationCitation: () => {},
  };

  function relations(count: number): Relation[] {
    return Array.from({ length: count }, (_, index) => ({
      id: `rl_${index}`,
      type: "extends" as const,
      rationale: "One builds on the other.",
      evidence: "quote",
      origin: "agent" as const,
      status: "pinned" as const,
      fromId: "ci_1",
      toId: `ci_${index + 2}`,
      fromTitle: "Local-first software",
      toTitle: `Pinned target ${index}`,
      fromQuotes: [],
      toQuotes: [],
      createdAt: "2026-02-03T04:05:06Z",
      updatedAt: "2026-02-03T04:05:06Z",
    }));
  }

  it("keeps a pinned relation reachable past the fourth row", () => {
    render(<DetailPanel {...base} relations={relations(6)} />);
    expect(container.querySelectorAll("[data-detail-relation-id]")).toHaveLength(4);
    const more = container.querySelector("[data-action='detail-relations-more']");
    if (!more) throw new Error("the related list has no way to show every relation");
    expect(more.textContent).toContain("6");
    act(() => more.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(container.querySelectorAll("[data-detail-relation-id]")).toHaveLength(6);
    expect(container.querySelector("[data-detail-relation-id='rl_5']")).not.toBeNull();
  });

  it("shows every relation inline when they fit", () => {
    render(<DetailPanel {...base} relations={relations(3)} />);
    expect(container.querySelectorAll("[data-detail-relation-id]")).toHaveLength(3);
    expect(container.querySelector("[data-action='detail-relations-more']")).toBeNull();
  });
});

describe("TagChips", () => {
  const assignment = {
    id: "as_1",
    tagId: "tg_agent",
    resourceId: "ci_1",
    origin: "agent",
    createdAt: "2026-02-09T09:05:00Z",
  };

  it("names a Tag from the loaded list and never prints its id", () => {
    render(
      <TagChips
        tags={[
          {
            id: "tg_agent",
            name: "machine learning",
            pinned: false,
            origin: "agent",
            createdAt: "2026-02-09T09:05:00Z",
          },
        ]}
        assignments={[assignment]}
        onAssign={() => {}}
        onRemove={() => {}}
      />,
    );
    const chip = container.querySelector("[data-tag-id='tg_agent']");
    if (!chip) throw new Error("chip missing");
    expect(chip.textContent).toContain("machine learning");
    expect(chip.textContent).not.toContain("tg_agent");
  });

  it("holds a neutral label while the Tag list catches up", () => {
    render(
      <TagChips
        tags={[]}
        assignments={[assignment]}
        onAssign={() => {}}
        onRemove={() => {}}
      />,
    );
    const chip = container.querySelector("[data-tag-id='tg_agent']");
    if (!chip) throw new Error("chip missing");
    expect(chip.textContent).toContain("Tag");
    expect(chip.textContent).not.toContain("tg_agent");
  });
});
