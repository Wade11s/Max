// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState, Assignment, Item, Tag } from "./mygo";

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
  shortlisted: false,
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

const agentTag: Tag = {
  id: "tg_agent",
  name: "machine learning",
  pinned: false,
  origin: "agent",
  createdAt: "2026-02-09T09:05:00Z",
};

const agentAssignment: Assignment = {
  id: "as_agent",
  tagId: agentTag.id,
  resourceId: item.id,
  origin: "agent",
  reason: "主题相同",
  createdAt: "2026-02-09T09:05:00Z",
};

const agentState: AgentState = {
  settings: { provider: "magpie", acknowledged: true } as AgentState["settings"],
  active: null,
  contextPartial: false,
  tasks: [
    {
      id: "tk_relations",
      kind: "discover_relations",
      state: "succeeded",
      agentId: "pi",
      model: "magpie/dgx-spark/Inkling-2-Mini",
      language: "zh-Hans",
      createdAt: "2026-02-09T09:04:00Z",
      updatedAt: "2026-02-09T09:05:00Z",
    } as AgentState["tasks"][number],
  ],
  summary: null,
  chat: [],
};

// The completion notice is the only signal that the Agent Tag exists. Until a
// relation task settles, the service reports no Tag and no assignment, so a
// refresh that skips Tags leaves the chip without a name.
const service = vi.hoisted(() => ({
  settled: false,
  tags: [] as Tag[],
  assignments: [] as Assignment[],
}));

vi.mock("./api", () => ({
  api: {
    library: vi.fn(async () => ({ items: [{ ...item }], hasMore: false })),
    inbox: vi.fn(async () => ({ items: [], hasMore: false })),
    today: vi.fn(async () => ({ recommendations: [], entries: [], hidden: [], totalMinutes: 0, staleDays: 30 })),
    review: vi.fn(async () => null),
    timeline: vi.fn(async () => null),
    notes: vi.fn(async () => ({ notes: [], hasMore: false })),
    selections: vi.fn(async () => ({ passages: [], highlights: [], hasMore: false })),
    read: vi.fn(async () => null),
    open: vi.fn(async () => ({ ...item })),
    item: vi.fn(async () => ({ ...item })),
    tags: vi.fn(async () => (service.settled ? service.tags : [])),
    savedViews: vi.fn(async () => []),
    tagMerges: vi.fn(async () => []),
    tagDeleteProposals: vi.fn(async () => []),
    relations: vi.fn(async () => []),
    assignments: vi.fn(async () => (service.settled ? service.assignments : [])),
    agentState: vi.fn(async () => {
      service.settled = true;
      return agentState;
    }),
  },
}));

const { App } = await import("./App");

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  service.settled = false;
  service.tags = [agentTag];
  service.assignments = [agentAssignment];
  window.location.hash = "#/library";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.location.hash = "";
});

async function settle() {
  for (let pass = 0; pass < 8; pass += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function click(node: Element) {
  await act(async () => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await settle();
}

describe("Agent Tag refresh", () => {
  it("renders a new Agent Tag by name right after a relation task completes", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await settle();
    const card = container.querySelector("[data-item-id='ci_1']");
    if (!card) {
      throw new Error("library card missing");
    }
    await click(card);

    const chip = container.querySelector("[data-tag-id='tg_agent']");
    if (!chip) {
      throw new Error("the Agent Tag chip never appeared after the task completed");
    }
    expect(chip.textContent).toContain("machine learning");
    expect(chip.textContent).not.toContain("tg_agent");
    expect(chip.querySelector(".agent-mark")).not.toBeNull();
  });
});
