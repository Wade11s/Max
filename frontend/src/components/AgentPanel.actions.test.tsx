// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState } from "../mygo";
import { AgentPanel } from "./AgentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = "2026-02-03T04:05:08Z";
const state: AgentState = {
  settings: { acknowledged: true, provider: "magpie", defaultSummarize: "pi", defaultChat: "pi", defaultRelations: "pi" },
  summary: null,
  chat: [
    { id: "u1", taskId: "t1", role: "user", text: "第一问", citations: [], createdAt: at },
    { id: "a1", taskId: "t1", role: "assistant", text: "第一答", agentId: "pi", modelId: "m", citations: [], createdAt: at },
    { id: "u2", taskId: "t2", role: "user", text: "为什么 capture 要 boring？", citations: [], createdAt: at },
    { id: "a2", taskId: "t2", role: "assistant", text: "因为可靠。", agentId: "pi", modelId: "m", citations: [], createdAt: at },
  ],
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

function render(onChat: (q: string) => Promise<boolean>) {
  act(() =>
    root.render(
      <AgentPanel itemID="ci_1" readable state={state} selection={null} language="zh-Hans"
        onLanguage={() => {}} onEnable={() => {}} onSummary={() => {}} onRelations={() => {}}
        onChat={onChat} onCancel={() => {}} onSaveSummary={() => {}} onSaveChat={() => {}}
        onClearSelection={() => {}} onCitation={() => {}} onDefaultAgent={() => {}} busy={false} />,
    ),
  );
}

describe("Agent Chat answer actions", () => {
  it("offers Regenerate only on the newest answer and re-asks its question", async () => {
    const onChat = vi.fn(async () => true);
    render(onChat);
    const buttons = container.querySelectorAll<HTMLButtonElement>("[data-action='agent-chat-regenerate']");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.closest("li")?.dataset.messageId).toBe("a2");
    await act(async () => buttons[0]?.click());
    expect(onChat).toHaveBeenCalledWith("为什么 capture 要 boring？");
  });

  it("copies the answer text and says so", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(async () => true);
    const copy = container.querySelector<HTMLButtonElement>("li[data-message-id='a2'] [data-action='agent-copy-chat']");
    await act(async () => copy?.click());
    expect(writeText).toHaveBeenCalledWith("因为可靠。");
    expect(copy?.textContent).toBe("Copied");
  });
});
