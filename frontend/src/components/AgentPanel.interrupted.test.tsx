// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentState, AgentTask } from "../mygo";
import { AgentPanel } from "./AgentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task = (overrides: Partial<AgentTask>): AgentTask => ({
  id: "tk_1", kind: "chat", state: "failed", agentId: "pi", provider: "magpie", model: "m",
  language: "zh-Hans", createdAt: "2026-02-03T04:05:08Z", updatedAt: "2026-02-03T04:05:09Z",
  ...overrides,
});
const state = (tasks: AgentTask[]): AgentState => ({
  settings: { acknowledged: true, provider: "magpie", defaultSummarize: "pi", defaultChat: "pi", defaultRelations: "pi" },
  summary: null,
  chat: [],
  tasks,
  active: null,
  contextPartial: false,
});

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

function render(value: AgentState) {
  act(() =>
    root.render(
      <AgentPanel itemID="ci_1" readable state={value} selection={null} language="zh-Hans"
        onLanguage={() => {}} onEnable={() => {}} onSummary={() => {}} onRelations={() => {}}
        onChat={async () => true} onCancel={() => {}} onSaveSummary={() => {}} onSaveChat={() => {}}
        onClearSelection={() => {}} onCitation={() => {}} onDefaultAgent={() => {}} busy={false} />,
    ),
  );
  return container.querySelector("[data-task-state]");
}

describe("Agent task labels", () => {
  it("says a run was interrupted by quitting, not that the Agent failed", () => {
    const row = render(state([task({ errorCode: "interrupted", errorMessage: "the app stopped" })]));
    expect(row?.textContent).toContain("Interrupted when Max quit");
    expect(row?.textContent).not.toContain("Failed");
    expect(row?.querySelector(".agent-error")).toBeNull();
  });

  it("keeps Failed and the error for a real failure", () => {
    const row = render(state([task({ errorCode: "invalid_output", errorMessage: "no envelope" })]));
    expect(row?.textContent).toContain("Failed");
    expect(row?.querySelector(".agent-error")?.textContent).toContain("no envelope");
  });

  it("shows a running task's first-result time without a dangling separator", () => {
    const row = render(state([task({ state: "running", firstResultMs: 17500 })]));
    const timing = row?.querySelector(".agent-task-timing")?.textContent ?? "";
    expect(timing).toBe("first 17.5 s");
  });

  it("shows first-result and total for a finished task", () => {
    const row = render(state([task({ state: "succeeded", firstResultMs: 3800, startedAt: "2026-02-03T04:05:08Z", updatedAt: "2026-02-03T04:05:13Z" })]));
    expect(row?.querySelector(".agent-task-timing")?.textContent).toBe("first 3.8 s · 5.0 s");
  });
});
