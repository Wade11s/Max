import { expect, open, test } from "nsh/test";
import { mkdir, readdir, rmdir, unlink, writeFile } from "fs/promises";
import { ReaderService } from "./src/core/service";
import { GenerationStore } from "./src/core/store";
import { isolatedTestRoot } from "./src/core/test-fixtures";
import type { Fetched } from "./src/core/ingest";

const ROOT = process.env.MAX_READER_DATA_DIR;
const TITLE = "Agent UI fixture";
const URL = "https://example.com/agent-ui";
const URL2 = "https://example.com/agent-ui-2";
const MARKER = "citation target";
const PARA = "ALPHA marker 🙂 beta 中文 gamma delta citation target OMEGA. This paragraph supplies enough readable prose for the real extraction and citation path used by this Agent UI test.";
const HTML = `<!doctype html><html><head><title>${TITLE}</title></head><body><main><article><h1>${TITLE}</h1><p>${PARA}</p><p>Second paragraph adds enough additional ordinary prose to satisfy the extraction quality gate and keeps the fixture representative of a saved article.</p></article></main></body></html>`;
const fetcher = async (url: string): Promise<Fetched> => {
  if (url !== URL && url !== URL2) throw new Error(`unexpected fixture URL ${url}`);
  const title = url === URL ? TITLE : `${TITLE} second`;
  const html = HTML.replaceAll(TITLE, title);
  return { bytes: new TextEncoder().encode(html), finalUrl: url, mediaType: "text/html" };
};

async function remove(path: string): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => null);
  if (!entries) return unlink(path).catch(() => undefined);
  for (const entry of entries) await remove(`${path}/${entry.name}`);
  await rmdir(path);
}

async function freshRoot(label: string): Promise<string> {
  if (!ROOT?.startsWith("/")) throw new Error("isolated MAX_READER_DATA_DIR is required");
  const entries = await readdir(ROOT).catch(() => [] as string[]);
  if (entries.includes("current.json") && !entries.includes(".agent-ui-root")) {
    throw new Error("refusing to reset an unmarked Agent UI store");
  }
  for (const entry of entries) {
    if (["current.json", "generations", "blobs"].includes(entry)) await remove(`${ROOT}/${entry}`);
  }
  await mkdir(ROOT, { recursive: true });
  await writeFile(`${ROOT}/.agent-ui-root`, label);
  return ROOT;
}

async function seed(label: string, acknowledged: boolean) {
  const root = await freshRoot(label);
  const service = new ReaderService({ fetcher, nowMs: () => Date.now() });
  await service.open(root);
  const captured = await service.captureUrl(URL);
  const snapshot = await service.readerSnapshot(captured.item.id);
  const block = snapshot.blocks[0];
  if (!block) throw new Error("missing fixture block");
  const offset = block.text.indexOf(MARKER);
  const startRune = block.startRune + [...block.text.slice(0, offset)].length;
  const citation = {
    versionId: snapshot.versionId,
    blockId: block.id,
    quote: MARKER,
    startRune,
    endRune: startRune + [...MARKER].length,
    page: block.page ?? null,
  };
  if (acknowledged) await service.acknowledgeAgentProvider(true);
  return { root, service, contentId: captured.item.id, citation };
}

async function completeSummary(seedValue: Awaited<ReturnType<typeof seed>>) {
  const submission = await seedValue.service.submitTask({
    kind: "summarize", agentId: "pi", provider: "magpie", modelId: "dgx-spark/Inkling-2-Mini",
    language: "zh-Hans", idempotencyKey: "summary:ui-fixture", contentId: seedValue.contentId,
  });
  await seedValue.service.startTask({ taskId: submission.task.id });
  await seedValue.service.completeSummaryTask({
    taskId: submission.task.id,
    claims: [{ text: "本地阅读保留可点击的原文引用。", citations: [seedValue.citation] }],
  });
}

async function completeChat(seedValue: Awaited<ReturnType<typeof seed>>, cancel = false) {
  const submission = await seedValue.service.submitTask({
    kind: "chat", agentId: "pi", provider: "magpie", modelId: "dgx-spark/Inkling-2-Mini",
    language: "zh-Hans", idempotencyKey: "chat:ui-fixture", contentId: seedValue.contentId,
    question: "这段文字保存了什么？",
  });
  await seedValue.service.startTask({ taskId: submission.task.id });
  if (cancel) {
    await seedValue.service.cancelTask({ taskId: submission.task.id });
  } else {
    await seedValue.service.completeChatTask({
      taskId: submission.task.id,
      content: "它保留了原文和引用。",
      citations: [seedValue.citation],
    });
  }
  return submission;
}

test("Agent disclosure and defaults persist, and standalone page opens Reader", async () => {
  const seeded = await seed("disclosure", false);
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "macos", network: "live" });
  await app.press("id:nav-agent-button");
  await app.waitFor("id:agent-disclosure");
  await app.press("id:agent-enable-button");
  await app.waitFor("id:agent-summary-button");
  await app.press("label:Default agent for Chat");
  await app.press("text:fx");
  await app.waitUntil(() => app.texts().includes("Chat: fx"), { timeout: 10000 });
  const reopened = new ReaderService({ fetcher });
  await reopened.open(seeded.root);
  const settings = await reopened.agentSettings();
  expect(settings.acknowledged).toBe(true);
  expect(settings.defaultChat).toBe("fx");
  await app.press("id:agent-open-reader-button");
  await app.waitFor("id:reader-surface");
}, 60000);

test("Agent page renders stored Summary and Chat and activates exact citations", async () => {
  const seeded = await seed("stored-agent", true);
  await completeSummary(seeded);
  await completeChat(seeded);
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "macos", network: "live" });
  await app.press("id:nav-agent-button");
  await app.waitFor("id:summary-claim-0");
  expect(app.texts()).toContain("本地阅读保留可点击的原文引用。");
  expect(app.texts()).toContain("这段文字保存了什么？");
  expect(app.texts()).toContain("它保留了原文和引用。");
  await app.press("id:save-summary-note-button");
  await app.wait(300);
  const chatMessages = await seeded.service.listChatMessages({ contentId: seeded.contentId });
  const assistant = chatMessages.find((message) => message.role === "assistant");
  if (!assistant) throw new Error("missing assistant fixture");
  await app.press(`id:save-chat-note-${assistant.id}`);
  await app.wait(300);
  const reopened = new ReaderService({ fetcher });
  await reopened.open(seeded.root);
  const notes = await reopened.notesSnapshot(seeded.contentId);
  expect(notes.notes.length).toBe(2);
  expect(notes.notes.map((note) => note.title).sort()).toEqual(["Chat answer on Agent UI fixture", "Summary v1"]);
  expect(notes.notes.every((note) => note.markdown.includes("Generated by pi · dgx-spark/Inkling-2-Mini"))).toBe(true);
  const stored = new GenerationStore(seeded.root);
  await stored.open();
  expect(stored.state.noteRevisions.length).toBe(2);
  expect(new Set(stored.state.noteRevisions.map((revision) => revision.taskId)).size).toBe(2);
  expect(stored.state.noteRevisions.every((revision) => revision.origin === "human" && revision.taskId !== "")).toBe(true);
  await app.press(`label:Show summary citation: ${MARKER}`);
  await app.waitFor("id:reader-surface");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("Showing citation:")), { timeout: 10000 });
  const active = app.spanStyle("id:reader-text-0 >> text:citation target").backgroundColor ?? null;
  expect(active).toBeTruthy();
}, 60000);

test("switching items clears the previous Agent answer and question state", async () => {
  const seeded = await seed("agent-item-switch", true);
  await completeSummary(seeded);
  const second = await seeded.service.captureUrl(URL2);
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "macos", network: "live" });
  await app.press("id:nav-agent-button");
  await app.press(`item-${seeded.contentId}`);
  await app.waitFor("id:summary-claim-0");
  expect(app.texts()).toContain("本地阅读保留可点击的原文引用。");
  await app.type("label:Ask about this item", "question for the first item");
  await app.press(`item-${second.item.id}`);
  await app.waitUntil(() => !app.texts().includes("本地阅读保留可点击的原文引用。"), { timeout: 10000 });
  expect(app.texts()).not.toContain("question for the first item");
  expect(app.texts()).toContain("No summary yet.");
}, 60000);

test("Chat submission stores one user turn and cancellation stores no assistant artifact", async () => {
  const seeded = await seed("chat-cancel", true);
  const submission = await completeChat(seeded, true);
  const messages = await seeded.service.listChatMessages({ contentId: seeded.contentId });
  expect(messages.length).toBe(1);
  expect(messages[0]?.role).toBe("user");
  expect(messages[0]?.content).toBe("这段文字保存了什么？");
  expect(messages[0]?.sequence).toBe(1);
  expect(messages[0]?.taskId).toBe(submission.task.id);
  const again = await seeded.service.submitTask({
    kind: "chat", agentId: "pi", provider: "magpie", modelId: "dgx-spark/Inkling-2-Mini",
    language: "zh-Hans", idempotencyKey: "chat:ui-fixture", contentId: seeded.contentId,
    question: "这段文字保存了什么？",
  });
  expect(again.created).toBe(true);
  const retriedMessages = await seeded.service.listChatMessages({ contentId: seeded.contentId });
  expect(retriedMessages.length).toBe(2);
  expect(retriedMessages.map((message) => message.role)).toEqual(["user", "user"]);
  expect(retriedMessages.map((message) => message.sequence)).toEqual([1, 2]);
});
