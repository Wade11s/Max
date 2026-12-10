import { expect, test } from "nsh/test";
import { mkdir, readFile, writeFile } from "fs/promises";
import { blockAnchor } from "./ingest";
import type { Fetched } from "./ingest";
import { ReaderService } from "./service";
import { GenerationStore } from "./store";
import {
  ARTICLE_P2,
  ARTICLE_P2_RETRIED,
  articleHtml,
  isolatedTestRoot,
  makeSyntheticPdf,
  runeIndexOf,
} from "./test-fixtures";
import {
  newVersionId,
  runeCount,
  type ContentItem,
  type ListItemsInput,
} from "./types";

function testRoot(label: string): string {
  return isolatedTestRoot(label);
}

async function currentGeneration(root: string): Promise<number> {
  const pointer = JSON.parse(await readFile(`${root}/current.json`, "utf8")) as {
    generation: number;
  };
  return pointer.generation;
}

function htmlResponse(html: string, finalUrl: string): Fetched {
  return {
    bytes: new TextEncoder().encode(html),
    finalUrl,
    mediaType: "text/html",
  };
}

test("capture, snapshot, duplicate, selection, citation, and retry form one path", async () => {
  const root = testRoot("flow");
  let fetchCount = 0;
  let served = articleHtml(ARTICLE_P2);
  const fetcher = async (url: string): Promise<Fetched> => {
    fetchCount += 1;
    return htmlResponse(served, url);
  };
  const service = new ReaderService({ fetcher });
  const report = await service.open(root);
  expect(report.schemaVersion).toBe(1);
  expect(report.integrity).toBe("ok");
  expect(report.foreignKeysClean).toBe(true);

  const outcome = await service.captureUrl(
    "https://www.example.com/article?utm_source=newsletter",
  );
  expect(outcome.duplicate).toBe(false);
  expect(outcome.ordinal).toBe(1);
  expect(outcome.item.title).toBe("Fixture Article");
  expect(outcome.item.canonicalUrl).toBe("https://example.com/article");
  expect(fetchCount).toBe(1);
  const afterCapture = await currentGeneration(root);

  const listed = await service.listItems();
  expect(listed.length).toBe(1);
  expect(listed[0].id).toBe(outcome.item.id);
  expect(listed[0].currentVersionId).toBe(outcome.versionId);

  const snapshot = await service.readerSnapshot(outcome.item.id);
  expect(snapshot.versionId).toBe(outcome.versionId);
  expect(snapshot.ordinal).toBe(1);
  expect(snapshot.blocks.length).toBe(2);
  expect(snapshot.hasMoreBlocks).toBe(false);
  expect(snapshot.blocks[1].startRune).toBe(snapshot.blocks[0].endRune + 2);
  snapshot.blocks.forEach((block, index) => {
    expect(blockAnchor("html", index, block.text)).toBe(block.anchor);
    expect(runeCount(block.text)).toBe(block.endRune - block.startRune);
  });
  expect(outcome.normalizedChars).toBe(
    runeCount(snapshot.blocks.map((b) => b.text).join("\n\n")),
  );

  const duplicate = await service.captureUrl("https://example.com/article/");
  expect(duplicate.duplicate).toBe(true);
  expect(duplicate.item.id).toBe(outcome.item.id);
  expect(duplicate.versionId).toBe(outcome.versionId);
  expect(fetchCount).toBe(1);
  expect(await currentGeneration(root)).toBe(afterCapture);

  const block = snapshot.blocks[0];
  const markerStart = block.startRune + runeIndexOf(block.text, "中文");
  const selection = {
    itemId: outcome.item.id,
    versionId: outcome.versionId,
    blockId: block.id,
    startRune: markerStart,
    endRune: markerStart + 2,
  };
  const saved = await service.saveSelection(selection);
  expect(saved.resourceId.startsWith("rs_")).toBe(true);
  expect(saved.anchor.quote).toBe("中文");

  const citation = await service.saveAgentCitation({
    ...selection,
    claimText: "Fixture claim",
  });
  expect(citation.anchor).toEqual(saved.anchor);

  const withAnchors = await service.readerSnapshot(outcome.item.id);
  expect(withAnchors.passages).toEqual([saved.anchor]);
  expect(withAnchors.agentCitations).toEqual([citation.anchor]);
  const afterCitation = await currentGeneration(root);
  expect(afterCitation).toBe(afterCapture + 2);

  await expect(
    service.saveSelection({ ...selection, versionId: newVersionId() }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.saveSelection({
      ...selection,
      endRune: block.endRune + 1,
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.saveSelection({ ...selection, startRune: selection.endRune, endRune: selection.endRune }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.saveAgentCitation({ ...selection, claimText: "  " }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.saveSelection({ ...selection, blockId: "xx_nope" }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await currentGeneration(root)).toBe(afterCitation);
  const unchanged = await service.readerSnapshot(outcome.item.id);
  expect(unchanged.passages.length).toBe(1);
  expect(unchanged.agentCitations.length).toBe(1);

  served = articleHtml(ARTICLE_P2_RETRIED);
  const retried = await service.retryVersion(outcome.item.id);
  expect(retried.duplicate).toBe(false);
  expect(retried.ordinal).toBe(2);
  expect(retried.versionId).not.toBe(outcome.versionId);
  expect(fetchCount).toBe(2);
  expect(await currentGeneration(root)).toBe(afterCitation + 1);

  const retriedSnapshot = await service.readerSnapshot(outcome.item.id);
  expect(retriedSnapshot.ordinal).toBe(2);
  expect(retriedSnapshot.versionId).toBe(retried.versionId);
  expect(retriedSnapshot.blocks[1].text).toContain("Replacement paragraph");

  const oldSaved = await service.saveSelection(selection);
  expect(oldSaved.anchor.versionId).toBe(outcome.versionId);
});

test("capturePdf stores pages and duplicates by content hash", async () => {
  const root = testRoot("pdf");
  const service = new ReaderService({
    fetcher: async () => {
      throw new Error("fetch must not be used for PDF files");
    },
  });
  await service.open(root);
  const outcome = await service.capturePdf(makeSyntheticPdf(), "synthetic.pdf");
  expect(outcome.duplicate).toBe(false);
  expect(outcome.item.title).toBe("synthetic.pdf");
  const duplicate = await service.capturePdf(makeSyntheticPdf(), "synthetic.pdf");
  expect(duplicate.duplicate).toBe(true);
  expect(duplicate.item.id).toBe(outcome.item.id);

  const snapshot = await service.readerSnapshot(outcome.item.id);
  expect(snapshot.blocks.length).toBe(2);
  expect(snapshot.blocks[0].page).toBe(1);
  expect(snapshot.blocks[1].page).toBe(2);
  const first = snapshot.blocks[0];
  const start = first.startRune + runeIndexOf(first.text, "page one marker");
  const saved = await service.saveSelection({
    itemId: outcome.item.id,
    versionId: snapshot.versionId,
    blockId: first.id,
    startRune: start,
    endRune: start + runeCount("page one marker"),
  });
  expect(saved.anchor.quote).toBe("page one marker");
  expect(saved.anchor.page).toBe(1);
});

test("generation recovery falls back to the latest valid state", async () => {
  const root = testRoot("recovery");
  const fetcher = async (url: string): Promise<Fetched> =>
    htmlResponse(articleHtml(ARTICLE_P2), url);
  const service = new ReaderService({ fetcher });
  await service.open(root);
  const outcome = await service.captureUrl("https://example.com/recovery");
  const snapshot = await service.readerSnapshot(outcome.item.id);
  const block = snapshot.blocks[0];
  await service.saveSelection({
    itemId: outcome.item.id,
    versionId: snapshot.versionId,
    blockId: block.id,
    startRune: block.startRune,
    endRune: block.startRune + 5,
  });
  expect(await currentGeneration(root)).toBe(2);

  await writeFile(`${root}/current.json`, "{broken");
  const recovered = new ReaderService({ fetcher });
  await recovered.open(root);
  const recoveredSnapshot = await recovered.readerSnapshot(outcome.item.id);
  expect(recoveredSnapshot.passages.length).toBe(1);

  await writeFile(`${root}/generations/00000002/state.json`, "{broken");
  await writeFile(`${root}/current.json`, "{broken");
  const fallenBack = new ReaderService({ fetcher });
  await fallenBack.open(root);
  const fallbackSnapshot = await fallenBack.readerSnapshot(outcome.item.id);
  expect(fallbackSnapshot.blocks.length).toBe(2);
  expect(fallbackSnapshot.passages.length).toBe(0);
  expect(await currentGeneration(root)).toBe(1);
});

test("a newer schema fails closed on open", async () => {
  const root = testRoot("newer");
  const service = new ReaderService();
  await service.open(root);
  await service.capturePdf(makeSyntheticPdf(), "synthetic.pdf");
  await mkdir(`${root}/generations/00000002`, { recursive: true });
  await writeFile(
    `${root}/generations/00000002/state.json`,
    JSON.stringify({ schemaVersion: 2, generation: 2 }),
  );
  await writeFile(
    `${root}/current.json`,
    JSON.stringify({ schemaVersion: 2, generation: 2 }),
  );
  const reopened = new ReaderService();
  await expect(reopened.open(root)).rejects.toMatchObject({
    code: "newer_schema",
  });
});

test("open records one reading transition and finish appends a second", async () => {
  const root = testRoot("reading-open");
  const service = new ReaderService({
    fetcher: async (url) => htmlResponse(articleHtml(ARTICLE_P2), url),
  });
  await service.open(root);
  const captured = await service.captureUrl("https://example.com/reading-open");
  const before = await currentGeneration(root);
  const opened = await service.readingCommand({ itemId: captured.item.id, action: "open" });
  expect(opened.item.readingState).toBe("reading");
  expect(opened.item.lastOpenedAtMs).not.toBeNull();
  expect(opened.item.triagedAtMs).not.toBeNull();
  const store = new GenerationStore(root);
  await store.open();
  expect(store.state.readingEvents.length).toBe(1);
  expect(store.state.readingEvents[0].kind).toBe("open");
  expect(store.generation).toBe(before + 1);
  const finished = await service.readingCommand({
    itemId: captured.item.id,
    action: "finish",
    completionKind: "read",
  });
  expect(finished.item.readingState).toBe("finished");
  expect(finished.item.completionKind).toBe("read");
  expect(finished.item.progressBps).toBe(10000);
  const afterFinish = new GenerationStore(root);
  await afterFinish.open();
  expect(afterFinish.state.readingEvents.length).toBe(2);
  expect(afterFinish.state.readingEvents[1].kind).toBe("finish");
  expect(afterFinish.generation).toBe(before + 2);
});

test("a throwing mutator rolls back every sibling write", async () => {
  const root = testRoot("rollback");
  const store = new GenerationStore(root);
  await store.open();
  const item: ContentItem = {
    id: "ci_rollback0123456789abcd",
    title: "Rolled back",
    author: "",
    source: "",
    canonicalUrl: "https://example.com/rollback",
    contentType: "blog",
    currentVersionId: "",
    readingState: "unread",
    completionKind: "",
    progressBps: 0,
    acquiredAtMs: 1,
    updatedAtMs: 1,
    lastOpenedAtMs: null,
    completedAtMs: null,
    archivedAtMs: null,
    shortlistedAtMs: null,
    triagedAtMs: null,
    plannedForMs: null,
  };
  await expect(
    store.transact((draft) => {
      draft.items.push(item);
      draft.items.push(item);
      return undefined;
    }),
  ).rejects.toMatchObject({ code: "store" });
  expect(store.state.items.length).toBe(0);
  expect(store.generation).toBe(0);

  await expect(
    store.transact((draft) => {
      draft.items.push(item);
      throw new Error("boom");
    }),
  ).rejects.toThrow("boom");
  expect(store.state.items.length).toBe(0);

  await store.transact((draft) => {
    draft.items.push(item);
  });
  expect(store.state.items.length).toBe(1);
  expect(store.generation).toBe(1);
});

test("library pages at 30 items after filters and sort, and rejects bad offsets", async () => {
  const root = testRoot("paging");
  const fetcher = async (url: string): Promise<Fetched> =>
    htmlResponse(
      articleHtml(`${ARTICLE_P2} Page marker ${url} keeps bytes distinct.`),
      url,
    );
  let now = 1_700_000_000_000;
  const service = new ReaderService({ fetcher, nowMs: () => now });
  await service.open(root);
  const ids: string[] = [];
  for (let index = 1; index <= 35; index++) {
    now += 60_000;
    const nn = String(index).padStart(2, "0");
    ids.push((await service.captureUrl(`https://example.com/paged/${nn}`)).item.id);
  }

  const pageOne = await service.listItems();
  expect(pageOne.length).toBe(30);
  expect(pageOne.map((item) => item.id)).toEqual(ids.slice(5).reverse());
  expect((await service.listItems({ offset: 0 })).map((item) => item.id)).toEqual(
    pageOne.map((item) => item.id),
  );

  const pageTwo = await service.listItems({ offset: 30 });
  expect(pageTwo.length).toBe(5);
  expect(pageTwo.map((item) => item.id)).toEqual(ids.slice(0, 5).reverse());
  expect(await service.listItems({ offset: 35 })).toEqual([]);
  expect(await service.listItems({ offset: 1000 })).toEqual([]);

  const oldestPageTwo = await service.listItems({ sort: "oldest", offset: 30 });
  expect(oldestPageTwo.map((item) => item.id)).toEqual(ids.slice(30));

  for (const itemId of ids.slice(30)) {
    await service.readingCommand({
      itemId,
      action: "finish",
      completionKind: "read",
    });
  }
  const finished = await service.listItems({
    readingState: "finished",
    sort: "oldest",
  });
  expect(finished.map((item) => item.id)).toEqual(ids.slice(30));
  expect(
    await service.listItems({
      readingState: "finished",
      sort: "oldest",
      offset: 5,
    }),
  ).toEqual([]);
  expect((await service.listItems()).length).toBe(30);

  for (const offset of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    await expect(service.listItems({ offset })).rejects.toMatchObject({
      code: "invalid",
    });
  }
  await expect(
    service.listItems({ offset: "10" } as unknown as ListItemsInput),
  ).rejects.toMatchObject({ code: "invalid" });
  expect((await service.listItems({ offset: 30 })).length).toBe(5);
});
