// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState } from "../mygo";
import { AgentPanel } from "./AgentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state: AgentState = {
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

function mount(onChat: (q: string) => Promise<boolean>) {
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
        onChat={onChat}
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
  const input = container.querySelector<HTMLTextAreaElement>("[data-action='agent-chat-input']")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, "为什么 capture 要 boring？");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

async function press(input: HTMLTextAreaElement, init: KeyboardEventInit & { keyCode?: number }) {
  const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
  if (init.keyCode) Object.defineProperty(event, "keyCode", { value: init.keyCode });
  await act(async () => {
    input.dispatchEvent(event);
  });
  return event;
}

describe("Agent ask input", () => {
  it("sends on Enter", async () => {
    const onChat = vi.fn(async () => true);
    const input = mount(onChat);
    const event = await press(input, {});
    expect(event.defaultPrevented).toBe(true);
    expect(onChat).toHaveBeenCalledWith("为什么 capture 要 boring？");
  });

  it("keeps Shift+Enter as a newline", async () => {
    const onChat = vi.fn(async () => true);
    const input = mount(onChat);
    const event = await press(input, { shiftKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(onChat).not.toHaveBeenCalled();
  });

  it("does not send while an IME is composing", async () => {
    const onChat = vi.fn(async () => true);
    const input = mount(onChat);
    await press(input, { isComposing: true });
    await press(input, { keyCode: 229 });
    expect(onChat).not.toHaveBeenCalled();
  });

  it("sends once when Enter repeats during a pending submit", async () => {
    let resolve!: (v: boolean) => void;
    const onChat = vi.fn(() => new Promise<boolean>((r) => (resolve = r)));
    const input = mount(onChat);
    await press(input, {});
    await press(input, {});
    expect(onChat).toHaveBeenCalledTimes(1);
    await act(async () => resolve(true));
  });
});
