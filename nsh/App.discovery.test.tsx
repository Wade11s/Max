import { expect, open, test } from "nsh/test";
import { mkdir, readdir, rmdir, unlink, writeFile } from "fs/promises";
import type { Fetched } from "./src/core/ingest";
import { ReaderService } from "./src/core/service";
import { GenerationStore } from "./src/core/store";
import type { LibraryStateV1 } from "./src/core/types";

const ROOT = process.env.MAX_READER_DATA_DIR;
const TITLE = "Discovery UI fixture";
const SECOND_TITLE = "Discovery UI fixture second";
const URL = "https://example.com/discovery-ui";
const URL2 = "https://example.com/discovery-ui-2";
const MARKER = "citation target";
const PARA =
  "ALPHA marker 🙂 beta 中文 gamma delta citation target OMEGA. This paragraph supplies enough readable prose for the real extraction and citation path used by this discovery UI test.";
const HTML = `<!doctype html><html><head><title>${TITLE}</title></head><body><main><article><h1>${TITLE}</h1><p>${PARA}</p><p>Second paragraph adds enough additional ordinary prose to satisfy the extraction quality gate and keeps the fixture representative of a saved article.</p></article></main></body></html>`;

const fetcher = async (url: string): Promise<Fetched> => {
  if (url !== URL && url !== URL2) throw new Error(`unexpected fixture URL ${url}`);
  const title = url === URL ? TITLE : SECOND_TITLE;
  const html = HTML.replaceAll(TITLE, title);
  return {
    bytes: new TextEncoder().encode(html),
    finalUrl: url,
    mediaType: "text/html",
  };
};

async function remove(path: string): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true }).catch(
    () => null,
  );
  if (!entries) return unlink(path).catch(() => undefined);
  for (const entry of entries) await remove(`${path}/${entry.name}`);
  await rmdir(path);
}

async function freshRoot(label: string): Promise<string> {
  if (!ROOT?.startsWith("/")) {
    throw new Error("isolated MAX_READER_DATA_DIR is required");
  }
  const entries = await readdir(ROOT).catch(() => [] as string[]);
  if (entries.includes("current.json") && !entries.includes(".discovery-root")) {
    throw new Error("refusing to reset an unmarked discovery UI store");
  }
  for (const entry of entries) {
    if (["current.json", "generations", "blobs"].includes(entry)) {
      await remove(`${ROOT}/${entry}`);
    }
  }
  await mkdir(ROOT, { recursive: true });
  await writeFile(`${ROOT}/.discovery-root`, label);
  return ROOT;
}

async function seed(label: string) {
  const root = await freshRoot(label);
  const service = new ReaderService({ fetcher, nowMs: () => Date.now() });
  await service.open(root);
  const second = await service.captureUrl(URL2);
  const source = await service.captureUrl(URL);
  const tag = (await service.createTag({ name: "Old Topic" })).tag;
  await service.assignTag({ tagId: tag.id, resourceId: source.item.id });
  await service.acknowledgeAgentProvider(true);
  return {
    root,
    service,
    sourceId: source.item.id,
    secondId: second.item.id,
    tagId: tag.id,
  };
}

async function reopened(root: string): Promise<ReaderService> {
  const service = new ReaderService({ fetcher });
  await service.open(root);
  return service;
}

async function storedRecommendations(root: string): Promise<string[]> {
  const store = new GenerationStore(root);
  await store.open();
  const state = JSON.parse(JSON.stringify(store.state)) as LibraryStateV1;
  return (state.readingRecommendations ?? []).map((row) => row.reason);
}

test(
  "Find connections stores prompt-driven artifacts, reuses one task in context, and starts a new task after tags change",
  async () => {
    const { root, sourceId, secondId, tagId } = await seed("find-connections");
    const app = await open("./App.discovery-entry.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      network: "live",
    });
    await app.waitUntil(() => app.texts().includes(PARA), { timeout: 10000 });
    await app.press("id:inspector-tab-relations");
    await app.waitFor("id:find-connections-button");

    await app.press("id:find-connections-button");
    await app.waitUntil(() => app.texts().includes("Prompt tags: old topic"), {
      timeout: 15000,
    });
    await app.press("id:inspector-tab-tags");
    await app.waitUntil(
      () => app.texts().includes("Delete tag old topic?"),
      { timeout: 10000 },
    );
    await app.waitUntil(() => app.texts().includes("low value: old topic"), {
      timeout: 10000,
    });

    let store = await reopened(root);
    expect(await store.listTasks({ kind: "discover_relations" })).toHaveLength(1);
    const relations = await store.listRelations({ resourceId: sourceId });
    expect(relations.map((row) => row.relationType)).toEqual(["related"]);
    expect(relations[0].rationale).toBe("Prompt tags: old topic");
    let proposals = await store.listTagDeleteProposals();
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      tagId,
      tagName: "old topic",
      reason: "low value: old topic",
      resolvedAtMs: null,
    });
    expect(await storedRecommendations(root)).toEqual([
      `Read ${SECOND_TITLE} after old topic`,
    ]);

    await app.press("id:inspector-tab-relations");
    await app.press("id:find-connections-button");
    await app.waitUntil(
      () => app.texts().includes("Connections already up to date"),
      { timeout: 10000 },
    );
    store = await reopened(root);
    expect(await store.listTasks({ kind: "discover_relations" })).toHaveLength(1);
    expect(await store.listRelations({ resourceId: sourceId })).toHaveLength(1);
    expect(await store.listTagDeleteProposals()).toHaveLength(1);
    expect(await storedRecommendations(root)).toEqual([
      `Read ${SECOND_TITLE} after old topic`,
    ]);

    await app.press("id:inspector-tab-tags");
    await app.press("label:Rename tag: old topic");
    await app.waitFor("id:tag-rename-editor");
    await app.keyboard.press("mod+a");
    await app.type("label:Rename tag to", "New Topic");
    await app.press("id:tag-rename-save-button");
    await app.waitUntil(
      () => app.texts().some((text) => text.startsWith("Tag renamed:")),
      { timeout: 10000 },
    );
    await app.waitUntil(() => app.texts().includes("Delete tag new topic?"), {
      timeout: 10000,
    });
    expect(app.texts()).not.toContain("Delete tag old topic?");
    expect(app.texts()).toContain("low value: old topic");
    store = await reopened(root);
    proposals = await store.listTagDeleteProposals();
    expect(proposals).toHaveLength(1);
    expect(proposals[0].tagName).toBe("old topic");
    expect((await store.listTags()).map((tag) => tag.name)).toEqual([
      "new topic",
    ]);

    await app.press("id:inspector-tab-relations");
    await app.press("id:find-connections-button");
    await app.press("id:inspector-tab-tags");
    await app.waitUntil(() => app.texts().includes("low value: new topic"), {
      timeout: 15000,
    });
    await app.waitUntil(
      () =>
        app.texts().filter((text) => text === "Delete tag new topic?").length === 2,
      { timeout: 10000 },
    );
    store = await reopened(root);
    expect(await store.listTasks({ kind: "discover_relations" })).toHaveLength(2);
    proposals = await store.listTagDeleteProposals();
    expect(proposals).toHaveLength(2);
    expect(proposals.map((row) => row.tagName).sort()).toEqual([
      "new topic",
      "old topic",
    ]);
    expect(proposals.every((row) => row.resolvedAtMs === null)).toBe(true);
    expect((await storedRecommendations(root)).sort()).toEqual([
      `Read ${SECOND_TITLE} after new topic`,
      `Read ${SECOND_TITLE} after old topic`,
    ]);

    await app.press("id:nav-library-button");
    await app.press(`item-${secondId}`);
    await app.press("id:inspector-tab-tags");
    await app.waitUntil(
      () => app.texts().includes("No tags on this item yet."),
      { timeout: 10000 },
    );
    await app.press(`item-${sourceId}`);
    await app.press("id:inspector-tab-tags");
    await app.waitUntil(() => app.texts().includes("low value: new topic"), {
      timeout: 10000,
    });
    await app.waitUntil(
      () =>
        app.texts().filter((text) => text === "Delete tag new topic?").length === 2,
      { timeout: 10000 },
    );
    await app.press("id:inspector-tab-relations");
    expect(app.texts()).toContain("Prompt tags: old topic");
  },
  120000,
);
