import { expect, test } from "nsh/test";
import {
  completeChatTask,
  getTask,
  listChatMessages,
  open,
  reconcileTasks,
  startTask,
  streamTaskText,
  submitTask,
} from "../api/reader-core";
import { GenerationStore } from "./store";
import { isolatedTestRoot, runeIndexOf } from "./test-fixtures";
import {
  runeCount,
  type ContentItem,
  type ContentVersion,
  type TextBlockRecord,
} from "./types";

const ITEM_A = "ci_apiagentitem000000001";
const VER_A = "cv_apiagentver0000000001";
const BLOCK_A = "tb_apiagentblock00000001";
const TEXT_A = "Alpha api agent marker and a gamma delta citation target sentence.";

function item(): ContentItem {
  return {
    id: ITEM_A,
    title: "Seeded api agent item",
    author: "",
    source: "",
    canonicalUrl: "https://example.com/api-agent-item",
    contentType: "blog",
    currentVersionId: VER_A,
    readingState: "unread",
    completionKind: "",
    progressBps: 0,
    acquiredAtMs: 1_700_000_000_000,
    updatedAtMs: 1_700_000_000_000,
    lastOpenedAtMs: null,
    completedAtMs: null,
    archivedAtMs: null,
    shortlistedAtMs: null,
    triagedAtMs: null,
    plannedForMs: null,
  };
}

async function seed(root: string): Promise<void> {
  const store = new GenerationStore(root);
  await store.open();
  const blob = await store.putBlob(new TextEncoder().encode(TEXT_A), "text/plain");
  const size = new TextEncoder().encode(TEXT_A).length;
  const version: ContentVersion = {
    id: VER_A,
    contentId: ITEM_A,
    ordinal: 1,
    state: "succeeded",
    originalHash: blob.hash,
    originalSize: size,
    originalMediaType: "text/plain",
    normalizedHash: blob.hash,
    normalizedSize: size,
    normalizedMediaType: "text/plain",
    parser: "seed",
    sanitizer: "seed",
    retrieval: "seed",
    aliases: [],
    createdAtMs: 1_700_000_000_000,
    finalizedAtMs: 1_700_000_000_000,
  };
  const block: TextBlockRecord = {
    id: BLOCK_A,
    versionId: VER_A,
    contentId: ITEM_A,
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: runeCount(TEXT_A),
    page: 1,
    anchor: "seed-api-agent-block",
  };
  await store.transact((draft) => {
    draft.items.push(item());
    draft.versions.push(version);
    draft.blocks.push(block);
  });
}

test("api agent tasks delegate to the core", async () => {
  const root = isolatedTestRoot("api-agent");
  await seed(root);
  await open(root);

  const input = {
    kind: "chat" as const,
    agentId: "pi",
    provider: "magpie",
    modelId: "test-model",
    language: "en",
    idempotencyKey: "chat:api-1",
    contentId: ITEM_A,
  };
  const created = await submitTask(input);
  expect(created.created).toBe(true);
  expect(created.task.state).toBe("queued");

  const reused = await submitTask(input);
  expect(reused.created).toBe(false);
  expect(reused.task.id).toBe(created.task.id);

  const started = await startTask({ taskId: created.task.id });
  expect(started.state).toBe("running");
  expect(started.startedAtMs).not.toBeNull();

  const streamed = await streamTaskText({ taskId: created.task.id, text: "Gamma" });
  expect(streamed.firstResultAtMs).not.toBeNull();

  const quote = "gamma delta";
  const startRune = runeIndexOf(TEXT_A, quote);
  const outcome = await completeChatTask({
    taskId: created.task.id,
    content: "The gamma delta answer",
    citations: [
      {
        versionId: VER_A,
        blockId: BLOCK_A,
        quote,
        startRune,
        endRune: startRune + runeCount(quote),
        page: 1,
      },
    ],
  });
  expect(outcome.task.state).toBe("succeeded");
  expect(outcome.task.resultResourceId).toBe(outcome.message.id);
  expect(outcome.message.sequence).toBe(1);
  expect(outcome.message.citations).toEqual([
    { versionId: VER_A, blockId: BLOCK_A, quote, startRune, endRune: startRune + runeCount(quote), page: 1 },
  ]);

  expect((await getTask(created.task.id)).state).toBe("succeeded");
  expect((await listChatMessages({ contentId: ITEM_A })).map((row) => row.id)).toEqual([
    outcome.message.id,
  ]);
  expect((await reconcileTasks()).interrupted).toEqual([]);
});
