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
  CoreError,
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

async function storedVersions(root: string) {
  const store = new GenerationStore(root);
  await store.open();
  return store.state;
}

test("fetch failure leaves a listable failed item with no original and no knowledge text", async () => {
  const root = testRoot("fetch-failure");
  let fetchCount = 0;
  const service = new ReaderService({
    fetcher: async () => {
      fetchCount += 1;
      throw new Error("network down");
    },
  });
  await service.open(root);
  const outcome = await service.captureUrl("https://example.com/dead-link");
  expect(outcome.failed).toBe(true);
  expect(outcome.failureCode).toBe("fetch_failed");
  expect(outcome.failureMessage).toContain("network down");
  expect(outcome.duplicate).toBe(false);
  expect(outcome.ordinal).toBe(1);
  expect(outcome.normalizedHash).toBe("");
  expect(outcome.normalizedChars).toBe(0);
  expect(outcome.item.currentVersionId).toBe("");
  expect(outcome.item.failureCode).toBe("fetch_failed");
  expect(outcome.item.latestVersionState).toBe("failed");
  expect(outcome.item.latestOrdinal).toBe(1);

  const listed = await service.listItems();
  expect(listed.length).toBe(1);
  expect(listed[0].id).toBe(outcome.item.id);

  const snapshot = await service.readerSnapshot(outcome.item.id);
  expect(snapshot.readable).toBe(false);
  expect(snapshot.versionId).toBe(outcome.versionId);
  expect(snapshot.ordinal).toBe(1);
  expect(snapshot.normalizedHash).toBe("");
  expect(snapshot.blocks).toEqual([]);
  expect(snapshot.totalBlocks).toBe(0);
  expect(snapshot.failureCode).toBe("fetch_failed");
  expect(snapshot.latestVersionId).toBe(outcome.versionId);
  expect(snapshot.latestOrdinal).toBe(1);
  expect(snapshot.latestVersionState).toBe("failed");

  const state = await storedVersions(root);
  expect(state.items.length).toBe(1);
  expect(state.versions.length).toBe(1);
  expect(state.versions[0].state).toBe("failed");
  expect(state.versions[0].originalHash).toBe("");
  expect(state.versions[0].originalSize).toBe(0);
  expect(state.versions[0].normalizedHash).toBe("");
  expect(state.versions[0].normalizedSize).toBe(0);
  expect(state.blocks.length).toBe(0);
  expect(state.passages.length).toBe(0);
  expect(state.agentCitations.length).toBe(0);

  // A duplicate capture of the failed URL converges without fetching.
  const duplicate = await service.captureUrl("https://example.com/dead-link");
  expect(duplicate.duplicate).toBe(true);
  expect(duplicate.failed).toBe(true);
  expect(duplicate.versionId).toBe(outcome.versionId);
  expect(fetchCount).toBe(1);
  expect((await storedVersions(root)).versions.length).toBe(1);
});

test("HTTP status failures keep stable legacy codes", async () => {
  const root = testRoot("http-status");
  const service = new ReaderService({
    fetcher: async (url) => {
      if (url.includes("missing")) {
        throw new CoreError("http_status", "source returned HTTP 404 Not Found");
      }
      throw new CoreError("http_status", "source returned HTTP 403 Forbidden");
    },
  });
  await service.open(root);
  const dead = await service.captureUrl("https://example.com/missing");
  expect(dead.failed).toBe(true);
  expect(dead.failureCode).toBe("not_found");
  const restricted = await service.captureUrl("https://example.com/paywalled");
  expect(restricted.failed).toBe(true);
  expect(restricted.failureCode).toBe("restricted");
  expect((await service.listItems()).length).toBe(2);
});

test("extraction failure holds the original bytes in a failed version with no knowledge text", async () => {
  const root = testRoot("extraction-failure");
  const tiny =
    "<!doctype html><html><head><title>Tiny</title></head><body><p>short</p></body></html>";
  const service = new ReaderService({
    fetcher: async (url) => htmlResponse(tiny, url),
  });
  await service.open(root);
  const outcome = await service.captureUrl("https://example.com/no-body");
  expect(outcome.failed).toBe(true);
  expect(outcome.failureCode).toBe("missing_body");
  expect(outcome.item.currentVersionId).toBe("");
  const state = await storedVersions(root);
  expect(state.versions.length).toBe(1);
  const version = state.versions[0];
  expect(version.state).toBe("failed");
  expect(version.originalHash).toMatch(/^[0-9a-f]{64}$/);
  expect(version.originalSize).toBeGreaterThan(0);
  expect(version.normalizedHash).toBe("");
  expect(version.normalizedSize).toBe(0);
  expect(state.blocks.filter((block) => block.versionId === version.id).length).toBe(0);
  const snapshot = await service.readerSnapshot(outcome.item.id);
  expect(snapshot.readable).toBe(false);
  expect(snapshot.blocks).toEqual([]);
});

test("a successful retry replaces the current version and clears the failure", async () => {
  const root = testRoot("retry-success");
  let served: string | null = null;
  const service = new ReaderService({
    fetcher: async (url) => {
      if (served === null) throw new Error("source unavailable");
      return htmlResponse(served, url);
    },
  });
  await service.open(root);
  const failed = await service.captureUrl("https://example.com/flaky");
  expect(failed.failed).toBe(true);
  expect(failed.ordinal).toBe(1);

  served = articleHtml(ARTICLE_P2);
  const retried = await service.retryVersion(failed.item.id);
  expect(retried.failed).toBeUndefined();
  expect(retried.duplicate).toBe(false);
  expect(retried.ordinal).toBe(2);
  expect(retried.versionId).not.toBe(failed.versionId);
  expect(retried.item.currentVersionId).toBe(retried.versionId);
  expect(retried.item.failureCode).toBeUndefined();
  expect(retried.normalizedChars).toBeGreaterThan(0);

  const snapshot = await service.readerSnapshot(failed.item.id);
  expect(snapshot.readable).toBe(true);
  expect(snapshot.ordinal).toBe(2);
  expect(snapshot.latestOrdinal).toBe(2);
  expect(snapshot.latestVersionState).toBe("succeeded");
  expect(snapshot.failureCode).toBeUndefined();
  expect(snapshot.blocks.length).toBe(2);
  expect((await storedVersions(root)).versions.length).toBe(2);
});

test("a failed retry preserves the last readable version and reading state", async () => {
  const root = testRoot("retry-failure");
  let down = false;
  const service = new ReaderService({
    fetcher: async (url) => {
      if (down) throw new Error("source went away");
      return htmlResponse(articleHtml(ARTICLE_P2), url);
    },
  });
  await service.open(root);
  const captured = await service.captureUrl("https://example.com/stable");
  expect(captured.failed).toBeUndefined();
  const first = await service.readerSnapshot(captured.item.id);
  const block = first.blocks[0];
  const start = block.startRune + runeIndexOf(block.text, "中文");
  await service.saveSelection({
    itemId: captured.item.id,
    versionId: first.versionId,
    blockId: block.id,
    startRune: start,
    endRune: start + 2,
  });
  await service.readingCommand({
    itemId: captured.item.id,
    action: "progress",
    progressBps: 2500,
  });

  down = true;
  const retried = await service.retryVersion(captured.item.id);
  expect(retried.failed).toBe(true);
  expect(retried.failureCode).toBe("fetch_failed");
  expect(retried.ordinal).toBe(2);
  expect(retried.item.currentVersionId).toBe(captured.versionId);
  expect(retried.item.progressBps).toBe(2500);

  const snapshot = await service.readerSnapshot(captured.item.id);
  expect(snapshot.readable).toBe(true);
  expect(snapshot.versionId).toBe(captured.versionId);
  expect(snapshot.ordinal).toBe(1);
  expect(snapshot.latestOrdinal).toBe(2);
  expect(snapshot.latestVersionState).toBe("failed");
  expect(snapshot.failureCode).toBe("fetch_failed");
  expect(snapshot.blocks.map((b) => b.text)).toEqual(first.blocks.map((b) => b.text));
  expect(snapshot.passages.length).toBe(1);
  expect(snapshot.item.progressBps).toBe(2500);

  const state = await storedVersions(root);
  expect(state.versions.length).toBe(2);
  expect(state.items[0].currentVersionId).toBe(captured.versionId);
});

test("a failed duplicate capture preserves user state and adds no version", async () => {
  const root = testRoot("duplicate-preserves");
  let down = false;
  let fetchCount = 0;
  const service = new ReaderService({
    fetcher: async (url) => {
      fetchCount += 1;
      if (down) throw new Error("source went away");
      return htmlResponse(articleHtml(ARTICLE_P2), url);
    },
  });
  await service.open(root);
  const captured = await service.captureUrl("https://example.com/kept");
  await service.readingCommand({
    itemId: captured.item.id,
    action: "finish",
    completionKind: "skimmed",
  });
  const before = await storedVersions(root);
  expect(before.versions.length).toBe(1);

  down = true;
  const duplicate = await service.captureUrl("https://example.com/kept");
  expect(duplicate.duplicate).toBe(true);
  expect(duplicate.failed).toBeUndefined();
  expect(duplicate.versionId).toBe(captured.versionId);
  expect(fetchCount).toBe(1);
  const after = await storedVersions(root);
  expect(after.versions.length).toBe(1);
  expect(after.items[0].readingState).toBe("finished");
  expect(after.items[0].completionKind).toBe("skimmed");
  expect(after.items[0].currentVersionId).toBe(captured.versionId);
});

test("a failed PDF capture is listable and its retry appends a failed version", async () => {
  const root = testRoot("pdf-failure");
  const service = new ReaderService({
    fetcher: async () => {
      throw new Error("fetch must not be used for PDF files");
    },
  });
  await service.open(root);
  const garbage = new TextEncoder().encode("%PDF-1.4 not a real pdf at all");
  const outcome = await service.capturePdf(garbage, "broken.pdf");
  expect(outcome.failed).toBe(true);
  expect(outcome.ordinal).toBe(1);
  expect(outcome.item.title).toBe("broken.pdf");
  expect(outcome.item.currentVersionId).toBe("");
  const snapshot = await service.readerSnapshot(outcome.item.id);
  expect(snapshot.readable).toBe(false);
  expect(snapshot.blocks).toEqual([]);
  expect(snapshot.failureCode).toBeTruthy();

  const retried = await service.retryVersion(outcome.item.id);
  expect(retried.failed).toBe(true);
  expect(retried.ordinal).toBe(2);
  expect(retried.item.currentVersionId).toBe("");
  const state = await storedVersions(root);
  expect(state.versions.length).toBe(2);
  expect(state.versions.every((version) => version.state === "failed")).toBe(true);
  expect(state.blocks.length).toBe(0);
});

test("library pages after triage filters and rejects bad paging inputs", async () => {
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

  expect((await service.listItems({ triaged: true })).length).toBe(5);
  await service.readingCommand({ itemId: ids[0], action: "triage" });
  await service.readingCommand({ itemId: ids[1], action: "triage" });
  const triaged = await service.listItems({ triaged: true, sort: "oldest" });
  expect(triaged.map((item) => item.id)).toEqual([ids[0], ids[1], ...ids.slice(30)]);
  expect((await service.listItems({ triaged: false, sort: "oldest", offset: 25 })).length).toBe(3);
  await expect(
    service.listItems({ triaged: "false" } as unknown as ListItemsInput),
  ).rejects.toMatchObject({ code: "invalid" });
});

test("library query filters title, author, source, and canonical URL before paging", async () => {
  const root = testRoot("query");
  const store = new GenerationStore(root);
  await store.open();
  const fixture = (
    id: string,
    fields: Partial<ContentItem> &
      Pick<ContentItem, "title" | "canonicalUrl" | "acquiredAtMs">,
  ): ContentItem => ({
    id,
    author: "",
    source: "",
    contentType: "blog",
    currentVersionId: "",
    readingState: "unread",
    completionKind: "",
    progressBps: 0,
    updatedAtMs: fields.acquiredAtMs,
    lastOpenedAtMs: null,
    completedAtMs: null,
    archivedAtMs: null,
    shortlistedAtMs: null,
    triagedAtMs: null,
    plannedForMs: null,
    ...fields,
  });
  await store.transact((draft) => {
    draft.items.push(
      fixture("ci_queryitem000000000001", {
        title: "Alpha Study",
        author: "Ada Lovelace",
        source: "journal.example",
        canonicalUrl: "https://example.com/papers/alpha",
        contentType: "blog",
        acquiredAtMs: 100,
      }),
      fixture("ci_queryitem000000000002", {
        title: "Beta Notes",
        author: "Grace Hopper",
        source: "newsletter.example",
        canonicalUrl: "https://example.com/papers/beta",
        contentType: "paper",
        acquiredAtMs: 200,
      }),
      fixture("ci_queryitem000000000003", {
        title: "Gamma",
        canonicalUrl: "https://other.example/gamma",
        acquiredAtMs: 300,
      }),
    );
    for (let index = 1; index <= 35; index++) {
      const nn = String(index).padStart(2, "0");
      draft.items.push(
        fixture(`ci_pageditem${nn}000000000`, {
          title: `Paged ${nn}`,
          canonicalUrl: `https://needle.invalid/pagedneedle/${nn}`,
          acquiredAtMs: 1000 + index,
        }),
      );
    }
  });
  const service = new ReaderService({ nowMs: () => 5000 });
  await service.open(root);
  const idsFor = async (query: string): Promise<string[]> =>
    (await service.listItems({ query, sort: "oldest" })).map((item) => item.id);

  expect(await idsFor("alpha")).toEqual(["ci_queryitem000000000001"]);
  expect(await idsFor("LOVELACE")).toEqual(["ci_queryitem000000000001"]);
  expect(await idsFor("newsletter")).toEqual(["ci_queryitem000000000002"]);
  expect(await idsFor("other.example")).toEqual(["ci_queryitem000000000003"]);
  expect(await idsFor("  gamma  ")).toEqual(["ci_queryitem000000000003"]);
  expect(await idsFor("no-such-metadata")).toEqual([]);
  expect((await idsFor("")).length).toBe(30);
  expect((await service.listItems({ query: "   ", sort: "oldest" })).length).toBe(30);
  expect(
    (
      await service.listItems({
        query: "example.com",
        contentType: "blog",
        sort: "oldest",
      })
    ).map((item) => item.id),
  ).toEqual(["ci_queryitem000000000001"]);

  const filteredPageOne = await service.listItems({
    query: "pagedneedle",
    sort: "oldest",
  });
  expect(filteredPageOne.length).toBe(30);
  expect(filteredPageOne[0].id).toBe("ci_pageditem01000000000");
  const filteredPageTwo = await service.listItems({
    query: "pagedneedle",
    sort: "oldest",
    offset: 30,
  });
  expect(filteredPageTwo.length).toBe(5);
  expect(filteredPageTwo[4].id).toBe("ci_pageditem35000000000");
  expect(
    await service.listItems({ query: "pagedneedle", sort: "oldest", offset: 35 }),
  ).toEqual([]);
  await expect(
    service.listItems({ query: 42 } as unknown as ListItemsInput),
  ).rejects.toMatchObject({ code: "invalid" });
});
