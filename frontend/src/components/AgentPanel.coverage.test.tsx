// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentState } from "../mygo";
import { AgentPanel } from "./AgentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base: AgentState = {
  settings: { acknowledged: true, provider: "magpie", defaultSummarize: "pi", defaultChat: "pi", defaultRelations: "pi" },
  summary: null,
  chat: [],
  tasks: [],
  active: null,
  contextPartial: false,
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(state: AgentState) {
  act(() =>
    root.render(
      <AgentPanel
        itemID="ci_1"
        readable
        state={state}
        selection={null}
        language="zh-Hans"
        onLanguage={() => {}}
        onEnable={() => {}}
        onSummary={() => {}}
        onRelations={() => {}}
        onChat={async () => true}
        onCancel={() => {}}
        onSaveSummary={() => {}}
        onSaveChat={() => {}}
        onClearSelection={() => {}}
        onCitation={() => {}}
        onDefaultAgent={() => {}}
        busy={false}
      />,
    ),
  );
  return container.querySelector("[data-action='agent-chat-coverage']");
}

describe("Agent Chat coverage label", () => {
  it("tells the reader when Chat sees only part of the item", () => {
    const label = render({ ...base, contextPartial: true, contextCoverage: "The prompt includes 1 of 2 blocks, about 50% of the item." });
    expect(label?.textContent).toContain("1 of 2 blocks");
  });

  it("stays silent when Chat sees the whole item", () => {
    expect(render(base)).toBeNull();
  });
});
