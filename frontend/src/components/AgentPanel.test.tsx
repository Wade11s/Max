import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentState } from "../mygo";
import { AgentPanel } from "./AgentPanel";

function state(overrides: Partial<AgentState> = {}): AgentState {
  return {
    settings: {
      acknowledged: true,
      provider: "magpie",
      defaultSummarize: "pi",
      defaultChat: "pi",
      defaultRelations: "pi",
    },
    summary: null,
    chat: [],
    tasks: [],
    active: null,
    contextPartial: false,
    ...overrides,
  };
}

function render(value: AgentState, extra: { selection?: { blockId: string; quote: string; start: number; end: number } | null } = {}) {
  return renderToStaticMarkup(
    <AgentPanel
      itemID="ci_1"
      readable
      state={value}
      selection={extra.selection ?? null}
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
  );
}

describe("AgentPanel", () => {
  it("asks for provider disclosure before the first run", () => {
    const html = render(
      state({
        settings: { acknowledged: false, provider: "magpie", defaultSummarize: "pi", defaultChat: "pi", defaultRelations: "pi" },
      }),
    );
    expect(html).toContain("provider");
    expect(html).toContain("magpie");
    expect(html).toContain("data-action=\"agent-enable\"");
    expect(html).not.toContain("data-action=\"agent-summary\"");
  });

  it("lets the user choose the default Agent for every task kind", () => {
    const html = render(state());
    expect(html).toContain("data-action=\"agent-default-summarize\"");
    expect(html).toContain("data-action=\"agent-default-chat\"");
    expect(html).toContain("data-action=\"agent-default-relations\"");
    expect(html).toContain("Default Agent for Relations");
  });

  it("renders Summary claims with citations and identity", () => {
    const html = render(
      state({
        summary: {
          resource: "rs_1",
          contentId: "ci_1",
          taskId: "tk_1",
          version: 2,
          claims: [
            {
              text: "渡轮六点离港。",
              citations: [
                {
                  versionId: "cv_1",
                  blockId: "tb_1",
                  quote: "The ferry left at six.",
                  startChar: 27,
                  endChar: 49,
                  page: 3,
                },
              ],
            },
          ],
          agentId: "pi",
          modelId: "dgx-spark/Inkling-2-Mini",
          language: "zh-Hans",
          partial: true,
          coverage: "The prompt includes 2 of 40 blocks, about 5% of the item.",
          createdAt: "2026-02-03T04:05:06Z",
        },
      }),
    );
    expect(html).toContain("渡轮六点离港。");
    expect(html).toContain("The ferry left at six.");
    expect(html).toContain("dgx-spark/Inkling-2-Mini");
    expect(html).toContain("data-action=\"agent-summary-citation\"");
    expect(html).toContain("Partial Summary.");
    expect(html).toContain("2 of 40 blocks");
    expect(html).toContain("v2");
    expect(html).toContain("data-action=\"agent-save-summary\"");
  });

  it("renders Chat turns, selected text, and a cancel control for a running task", () => {
    const html = render(
      state({
        chat: [
          {
            id: "msg_1",
            taskId: "tk_2",
            role: "user",
            text: "When did the ferry leave?",
            citations: [],
            createdAt: "2026-02-03T04:05:06Z",
          },
          {
            id: "msg_2",
            taskId: "tk_2",
            role: "assistant",
            text: "渡轮六点离港。",
            agentId: "pi",
            modelId: "dgx-spark/Inkling-2-Mini",
            language: "zh-Hans",
            citations: [
              {
                versionId: "cv_1",
                blockId: "tb_1",
                quote: "The ferry left at six.",
                startChar: 27,
                endChar: 49,
              },
            ],
            createdAt: "2026-02-03T04:05:07Z",
          },
        ],
        active: {
          id: "tk_3",
          kind: "chat",
          state: "running",
          agentId: "pi",
          provider: "magpie",
          model: "dgx-spark/Inkling-2-Mini",
          language: "zh-Hans",
          firstResultMs: 900,
          createdAt: "2026-02-03T04:05:08Z",
          updatedAt: "2026-02-03T04:05:09Z",
        },
      }),
      { selection: { blockId: "tb_1", quote: "The ferry left at six.", start: 27, end: 49 } },
    );
    expect(html).toContain("When did the ferry leave?");
    expect(html).toContain("data-action=\"agent-save-chat\"");
    expect(html).toContain("data-action=\"agent-chat-citation\"");
    expect(html).toContain("data-action=\"agent-selection\"");
    expect(html).toContain("data-action=\"agent-cancel\"");
    expect(html).toContain("First text 0.9 s");
    expect(html).toContain("data-action=\"agent-chat-input\"");
  });

  it("shows failure codes and never claims a hidden fallback", () => {
    const html = render(
      state({
        tasks: [
          {
            id: "tk_4",
            kind: "summarize",
            state: "failed",
            agentId: "pi",
            provider: "magpie",
            model: "dgx-spark/Inkling-2-Mini",
            language: "zh-Hans",
            errorCode: "model_mismatch",
            errorMessage: "the agent selected another model",
            createdAt: "2026-02-03T04:05:08Z",
            updatedAt: "2026-02-03T04:05:09Z",
          },
        ],
      }),
    );
    expect(html).toContain("model_mismatch");
    expect(html).toContain("the agent selected another model");
    expect(html).toContain("does not fall back");
  });
});
