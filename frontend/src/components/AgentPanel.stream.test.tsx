// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentState, AgentTask } from "../mygo";
import { AgentPanel } from "./AgentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const running: AgentTask = {
  id: "tk_1", kind: "chat", state: "running", agentId: "pi", provider: "magpie", model: "m",
  language: "zh-Hans", createdAt: "2026-02-03T04:05:08Z", updatedAt: "2026-02-03T04:05:09Z",
};
const base: AgentState = {
  settings: { acknowledged: true, provider: "magpie", defaultSummarize: "pi", defaultChat: "pi", defaultRelations: "pi" },
  summary: null,
  chat: [{ id: "m1", taskId: "tk_1", role: "user", text: "何时出发？", citations: [], createdAt: "2026-02-03T04:05:08Z" }],
  tasks: [running],
  active: running,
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
      <AgentPanel itemID="ci_1" readable state={state} selection={null} language="zh-Hans"
        onLanguage={() => {}} onEnable={() => {}} onSummary={() => {}} onRelations={() => {}}
        onChat={async () => true} onCancel={() => {}} onSaveSummary={() => {}} onSaveChat={() => {}}
        onClearSelection={() => {}} onCitation={() => {}} onDefaultAgent={() => {}} busy={false} />,
    ),
  );
  return [...container.querySelectorAll<HTMLElement>(".agent-messages > li")];
}

describe("Agent Chat streaming", () => {
  it("shows the answer being written after the question it answers", () => {
    const rows = render({ ...base, active: { ...running, streamText: "渡轮六点" } });
    expect(rows.map((row) => row.dataset.messageRole)).toEqual(["user", "assistant"]);
    expect(rows[1]?.dataset.action).toBe("agent-chat-stream");
    expect(rows[1]?.textContent).toContain("渡轮六点");
  });

  it("says it is waiting before the first answer text", () => {
    const rows = render(base);
    expect(rows[1]?.textContent).toContain("Waiting for the answer");
  });

  it("drops the streaming row once the task is no longer active", () => {
    const rows = render({ ...base, active: null });
    expect(container.querySelector("[data-action='agent-chat-stream']")).toBeNull();
    expect(rows).toHaveLength(1);
  });
});
