// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState, AgentTask } from "../mygo";
import { AgentPanel } from "./AgentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task = (overrides: Partial<AgentTask>): AgentTask => ({
  id: "tk_1",
  kind: "chat",
  state: "running",
  agentId: "pi",
  provider: "magpie",
  model: "dgx-spark/Inkling-2-Mini",
  language: "zh-Hans",
  createdAt: "2026-02-03T04:05:08Z",
  updatedAt: "2026-02-03T04:05:09Z",
  ...overrides,
});

const state = (overrides: Partial<AgentState> = {}): AgentState => ({
  settings: { acknowledged: true, provider: "magpie", defaultSummarize: "pi", defaultChat: "pi", defaultRelations: "pi" },
  summary: null,
  chat: [],
  tasks: [],
  active: null,
  contextPartial: false,
  ...overrides,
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

function panel(value: AgentState, handlers: { onChat?: (q: string) => Promise<boolean>; onCancel?: (id: string) => unknown }) {
  return (
    <AgentPanel
      itemID="ci_1"
      readable
      state={value}
      selection={null}
      language="zh-Hans"
      onLanguage={() => {}}
      onEnable={() => {}}
      onSummary={() => {}}
      onRelations={() => {}}
      onChat={handlers.onChat ?? (async () => true)}
      onCancel={(id) => handlers.onCancel?.(id) as void}
      onSaveSummary={() => {}}
      onSaveChat={() => {}}
      onClearSelection={() => {}}
      onCitation={() => {}}
      onDefaultAgent={() => {}}
      busy={false}
    />
  );
}

function type(text: string) {
  const area = container.querySelector<HTMLTextAreaElement>("[data-action='agent-chat-input']");
  if (!area) throw new Error("input missing");
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return area;
}

async function submit() {
  const form = container.querySelector("form.agent-ask");
  if (!form) throw new Error("form missing");
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("Agent Chat behavior", () => {
  it("keeps the typed question when the submit is rejected", async () => {
    act(() => root.render(panel(state(), { onChat: async () => false })));
    const area = type("渡轮几点离港？");
    await submit();
    expect(area.value).toBe("渡轮几点离港？");
  });

  it("offers Ask again with the kept question after a Chat task fails", async () => {
    const onChat = vi.fn(async () => true);
    act(() => root.render(panel(state(), { onChat })));
    const area = type("渡轮几点离港？");
    await submit();
    expect(area.value).toBe("");
    act(() => root.render(panel(state({ tasks: [task({ state: "failed", errorCode: "agent_failed" })] }), { onChat })));
    const retry = container.querySelector<HTMLButtonElement>("[data-action='agent-chat-retry']");
    if (!retry) throw new Error("retry missing");
    await act(async () => retry.click());
    expect(onChat).toHaveBeenLastCalledWith("渡轮几点离港？");
  });

  it("disables Cancel while its own call is in flight", async () => {
    let release: () => void = () => {};
    const onCancel = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    act(() => root.render(panel(state({ active: task({}) }), { onCancel })));
    const cancel = container.querySelector<HTMLButtonElement>("[data-action='agent-cancel']");
    if (!cancel) throw new Error("cancel missing");
    await act(async () => cancel.click());
    expect(cancel.disabled).toBe(true);
    await act(async () => cancel.click());
    expect(onCancel).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });
});
