import { expect, open, test } from "nsh/test";
import { mkdir, readdir, rmdir, unlink, writeFile } from "fs/promises";
import type { Fetched } from "./src/core/ingest";
import { ReaderService } from "./src/core/service";
import { runeIndexOf } from "./src/core/test-fixtures";

const PARA0 =
  "ALPHA marker 🙂 beta 中文 gamma delta citation target OMEGA.";
const PARA1 =
  "Second paragraph stays plain for pointer and keyboard selection. Its additional words make this a complete article fixture rather than a fragment, so extraction can exercise the normal quality gate while every sentence remains original generated test content.";
const MAIN_TITLE = "NSH slice one fixture";
const MAIN_URL = "https://example.com/selection-probe";
const CAPTURED_TEXT = "Captured article body text for the reader.";
const CAPTURED_TITLE = "Captured article";
const CAPTURED_URL = "https://example.com/captured";
const CITATION_QUOTE = "citation target";

const ENV_DATA_DIR = process.env.MAX_READER_DATA_DIR;

const runes = (text: string): string[] => Array.from(text);

type Snapshot = Awaited<ReturnType<ReaderService["readerSnapshot"]>>;

type SeededItem = {
  itemId: string;
  title: string;
  snapshot: Snapshot;
};

type Seed = {
  root: string;
  service: ReaderService;
  nowRef: { now: number };
};

function fixtureHtml(title: string, firstParagraph: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
</head>
<body>
<header><nav><p>Navigation junk that extraction must drop completely from the captured article body here.</p></nav></header>
<main>
  <article>
    <h1>${title}</h1>
    <p>${firstParagraph}</p>
    <p>${PARA1}</p>
  </article>
</main>
<footer><p>Footer junk that extraction must drop from the captured article body as well.</p></footer>
</body>
</html>
`;
}

const PAGES = new Map<string, string>([
  [MAIN_URL, fixtureHtml(MAIN_TITLE, PARA0)],
  [CAPTURED_URL, fixtureHtml(CAPTURED_TITLE, CAPTURED_TEXT)],
]);

async function fixtureFetcher(url: string): Promise<Fetched> {
  const html = PAGES.get(url);
  if (html === undefined) {
    throw new Error(`no fixture page registered for ${url}`);
  }
  return {
    bytes: new TextEncoder().encode(html),
    finalUrl: url,
    mediaType: "text/html",
  };
}

const ROOT_MARKER = ".app-test-root";
const STORE_ENTRIES = ["current.json", "generations", "blobs"];

async function deleteEntry(path: string): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true }).catch(
    () => null,
  );
  if (entries === null) {
    await unlink(path).catch(() => undefined);
    return;
  }
  for (const entry of entries) {
    await deleteEntry(`${path}/${entry.name}`);
  }
  await rmdir(path);
}

async function resetRoot(root: string, label: string): Promise<void> {
  let entries: string[] = [];
  try {
    entries = await readdir(root);
  } catch {
    entries = [];
  }
  const hasMarker = entries.includes(ROOT_MARKER);
  const hasStore = entries.some((entry) => STORE_ENTRIES.includes(entry));
  if (!hasMarker && hasStore) {
    throw new Error(
      `refusing to reset MAX_READER_DATA_DIR ${root}: it holds a library store without the App test root marker; point MAX_READER_DATA_DIR at a dedicated scratch test root`,
    );
  }
  for (const entry of entries) {
    if (STORE_ENTRIES.includes(entry)) {
      await deleteEntry(`${root}/${entry}`);
    }
  }
  await mkdir(root, { recursive: true });
  if (!hasMarker) {
    await writeFile(`${root}/${ROOT_MARKER}`, `app-tags-relations ${label}\n`);
  }
}

async function makeSeed(label: string): Promise<Seed> {
  if (ENV_DATA_DIR === undefined || ENV_DATA_DIR === "") {
    throw new Error(
      "MAX_READER_DATA_DIR must be set to a dedicated isolated test root; refusing to fall back to the real home",
    );
  }
  if (!ENV_DATA_DIR.startsWith("/")) {
    throw new Error("MAX_READER_DATA_DIR must be an absolute path");
  }
  const root = ENV_DATA_DIR.replace(/\/+$/, "") || "/";
  await resetRoot(root, label);
  const nowRef = { now: Date.now() };
  const service = new ReaderService({
    fetcher: fixtureFetcher,
    nowMs: () => nowRef.now,
  });
  await service.open(root);
  return { root, service, nowRef };
}

async function captureAt(
  seed: Seed,
  url: string,
  atMs: number,
): Promise<SeededItem> {
  seed.nowRef.now = atMs;
  const outcome = await seed.service.captureUrl(url);
  const snapshot = await seed.service.readerSnapshot(outcome.item.id);
  return { itemId: outcome.item.id, title: outcome.item.title, snapshot };
}

async function seedPair(
  label: string,
): Promise<{ seed: Seed; main: SeededItem; second: SeededItem }> {
  const seed = await makeSeed(label);
  const base = Date.now();
  const second = await captureAt(seed, CAPTURED_URL, base - 60_000);
  const main = await captureAt(seed, MAIN_URL, base);
  return { seed, main, second };
}

async function freshService(seed: Seed): Promise<ReaderService> {
  const service = new ReaderService({ fetcher: fixtureFetcher });
  await service.open(seed.root);
  return service;
}

type OpenedApp = Awaited<ReturnType<typeof open>>;

async function openApp(root: string): Promise<OpenedApp> {
  expect(root).toBe((ENV_DATA_DIR ?? "").replace(/\/+$/, "") || "/");
  return open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "macos",
    network: "live",
  });
}

const hasText = (app: OpenedApp, text: string): boolean =>
  app.texts().some((t) => t === text);
const hasPrefix = (app: OpenedApp, prefix: string): boolean =>
  app.texts().some((t) => t.startsWith(prefix));
const textCount = (app: OpenedApp, text: string): number =>
  app.texts().filter((t) => t === text).length;
const waitForText = async (app: OpenedApp, text: string): Promise<void> => {
  await app.waitUntil(() => hasText(app, text), { timeout: 10000 });
};
const waitForPrefix = async (app: OpenedApp, prefix: string): Promise<void> => {
  await app.waitUntil(() => hasPrefix(app, prefix), { timeout: 10000 });
};

test(
  "Tags create-and-assign, duplicate assign, rename, remove, merge and confirmed delete",
  async () => {
    const { seed, main } = await seedPair("tags-journey");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:inspector-tab-tags");
    await waitForText(app, "No tags on this item yet.");
    await waitForText(app, "New tag name");

    await app.press("id:tag-add-button");
    await waitForText(app, "Enter a tag name to add.");
    expect((await (await freshService(seed)).listTags()).length).toBe(0);

    await app.type("label:New tag name", "Alpha Tag");
    await app.press("id:tag-add-button");
    await waitForPrefix(app, "Tag added: alpha tag");
    await app.waitFor("id:tags-panel");
    await waitForText(app, "alpha tag");
    expect(textCount(app, "alpha tag")).toBe(1);
    expect(hasText(app, "human")).toBe(true);
    let stored = await freshService(seed);
    expect((await stored.listTags()).map((tag) => tag.name)).toEqual([
      "alpha tag",
    ]);
    const firstAssignments = await stored.listTagAssignments({
      resourceId: main.itemId,
    });
    expect(firstAssignments.length).toBe(1);
    expect(firstAssignments[0].origin).toBe("human");

    await app.type("label:New tag name", "ALPHA TAG");
    await app.press("id:tag-add-button");
    await waitForPrefix(app, "Tag added: alpha tag");
    await app.waitUntil(() => textCount(app, "alpha tag") === 1, {
      timeout: 10000,
    });
    stored = await freshService(seed);
    expect((await stored.listTags()).length).toBe(1);
    expect(
      (await stored.listTagAssignments({ resourceId: main.itemId })).length,
    ).toBe(1);

    await app.type("label:New tag name", "Beta Tag");
    await app.press("id:tag-add-button");
    await waitForPrefix(app, "Tag added: beta tag");
    await waitForText(app, "beta tag");

    await app.press("label:Rename tag: beta tag");
    await app.waitFor("id:tag-rename-editor");
    await app.keyboard.press("mod+a");
    await app.type("label:Rename tag to", "Gamma Tag");
    await app.press("id:tag-rename-save-button");
    await waitForPrefix(app, "Tag renamed: gamma tag");
    await waitForText(app, "gamma tag");
    expect(hasText(app, "beta tag")).toBe(false);
    expect(
      (await (await freshService(seed)).listTags())
        .map((tag) => tag.name)
        .sort(),
    ).toEqual(["alpha tag", "gamma tag"]);

    await app.press("label:Remove tag: alpha tag from this item");
    await waitForPrefix(app, "Tag removed from this item");
    await app.waitUntil(() => !hasText(app, "alpha tag"), { timeout: 10000 });
    stored = await freshService(seed);
    expect(
      (await stored.listTags()).map((tag) => tag.name).sort(),
    ).toEqual(["alpha tag", "gamma tag"]);
    expect(
      (await stored.listTagAssignments({ resourceId: main.itemId })).length,
    ).toBe(1);

    await app.press("label:Merge tag: gamma tag into another tag");
    await app.waitFor("id:tag-merge-editor");
    await app.press("label:Merge gamma tag into alpha tag");
    await waitForPrefix(app, "Merged gamma tag into alpha tag");
    await app.waitUntil(() => !hasText(app, "gamma tag"), { timeout: 10000 });
    expect(textCount(app, "alpha tag")).toBe(1);
    stored = await freshService(seed);
    const activeTags = await stored.listTags();
    expect(activeTags.map((tag) => tag.name)).toEqual(["alpha tag"]);
    const mergedAssignments = await stored.listTagAssignments({
      resourceId: main.itemId,
    });
    expect(mergedAssignments.length).toBe(1);
    expect(mergedAssignments[0].tagId).toBe(activeTags[0].id);

    await app.press("label:Delete tag: alpha tag");
    await app.waitFor("id:tag-delete-confirm");
    expect(hasText(app, "alpha tag")).toBe(true);
    expect((await (await freshService(seed)).listTags()).length).toBe(1);
    await app.press("id:tag-delete-confirm-button");
    await waitForPrefix(app, "conflict: tag");
    expect(hasText(app, "alpha tag")).toBe(true);
    expect(
      (await (await freshService(seed)).listTags()).map((tag) => tag.name),
    ).toEqual(["alpha tag"]);
    await app.press("id:tag-delete-cancel-button");
    await app.waitUntil(() => app.layout("id:tag-delete-confirm") === null, {
      timeout: 10000,
    });

    await app.type("label:New tag name", "Disposable Tag");
    await app.press("id:tag-add-button");
    await waitForPrefix(app, "Tag added: disposable tag");
    await waitForText(app, "disposable tag");
    await app.press("label:Delete tag: disposable tag");
    await app.waitFor("id:tag-delete-confirm");
    expect(hasText(app, "disposable tag")).toBe(true);
    await app.press("id:tag-delete-confirm-button");
    await waitForPrefix(app, "Tag deleted");
    await app.waitUntil(() => !hasText(app, "disposable tag"), {
      timeout: 10000,
    });
    stored = await freshService(seed);
    expect((await stored.listTags()).map((tag) => tag.name)).toEqual([
      "alpha tag",
    ]);
    expect(
      (await stored.listTagAssignments({ resourceId: main.itemId })).length,
    ).toBe(1);
  },
  60000,
);

test("Tag merge exposes Undo and audit through the existing service", async () => {
  const { seed } = await seedPair("tags-merge-undo-ui");
  const app = await openApp(seed.root);
  await waitForText(app, PARA0);
  await app.press("id:inspector-tab-tags");
  await app.type("label:New tag name", "Undo Alpha");
  await app.press("id:tag-add-button");
  await waitForPrefix(app, "Tag added: undo alpha");
  await app.type("label:New tag name", "Undo Beta");
  await app.press("id:tag-add-button");
  await waitForPrefix(app, "Tag added: undo beta");

  await app.press("label:Merge tag: undo beta into another tag");
  await app.press("label:Merge undo beta into undo alpha");
  await waitForPrefix(app, "Merged undo beta into undo alpha");
  await app.waitFor("id:tag-merge-status");
  await app.waitFor("id:tag-audit");
  const merged = (await (await freshService(seed)).listTagMerges())[0];
  expect(merged.undoneAtMs).toBeNull();

  await app.press(`id:tag-merge-undo-${merged.id}`);
  await waitForPrefix(app, "Undid merge of undo beta into undo alpha");
  await waitForText(app, "undo beta");
  const service = await freshService(seed);
  expect((await service.listTags()).map((tag) => tag.name).sort()).toEqual([
    "undo alpha",
    "undo beta",
  ]);
  expect((await service.listTagMerges())[0].undoneAtMs).not.toBeNull();
  expect((await service.listTagAuditRows()).some((row) => row.action === "undo_merge")).toBe(true);
}, 60000);

test(
  "Relations suggest from Details, then pin one and dismiss another",
  async () => {
    const { seed, main, second } = await seedPair("relations-journey");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:inspector-tab-relations");
    await waitForText(app, "No relations for this item yet.");

    await app.press("id:relation-suggest-button");
    await waitForText(app, "Choose a target item for the relation.");
    expect(
      (await (await freshService(seed)).listRelations({ resourceId: main.itemId }))
        .length,
    ).toBe(0);

    await app.press(`label:Relation target: ${CAPTURED_TITLE}`);
    await app.press("label:Relation type: extends");
    await app.type("label:Relation rationale", "Both marker articles share evidence");
    await app.type("label:Relation evidence", "Shared marker evidence text");
    await app.press("id:relation-suggest-button");
    await waitForPrefix(app, "Relation suggested");
    await waitForText(app, "Both marker articles share evidence");
    expect(hasText(app, `→ ${CAPTURED_TITLE}`)).toBe(true);
    expect(hasText(app, "extends · suggested")).toBe(true);
    expect(hasText(app, "Shared marker evidence text")).toBe(true);

    let stored = await freshService(seed);
    let listed = await stored.listRelations({ resourceId: main.itemId });
    expect(listed.length).toBe(1);
    expect(listed[0]).toMatchObject({
      fromResourceId: main.itemId,
      toResourceId: second.itemId,
      relationType: "extends",
      status: "suggested",
      fromVersionId: main.snapshot.versionId,
      rationale: "Both marker articles share evidence",
      evidence: "Shared marker evidence text",
    });

    await app.press(`label:Pin relation: extends ${CAPTURED_TITLE}`);
    await waitForPrefix(app, "Relation pinned");
    await waitForText(app, "extends · pinned");
    stored = await freshService(seed);
    expect((await stored.getRelation(listed[0].id)).status).toBe("pinned");

    await app.press("label:Relation type: related");
    await app.type("label:Relation rationale", "Second relation rationale");
    await app.type("label:Relation evidence", "Second relation evidence");
    await app.press("id:relation-suggest-button");
    await waitForPrefix(app, "Relation suggested");
    await waitForText(app, "Second relation rationale");
    expect(hasText(app, "related · suggested")).toBe(true);

    stored = await freshService(seed);
    listed = await stored.listRelations({ resourceId: main.itemId });
    const dismissible = listed.find((row) => row.relationType === "related");
    expect(dismissible).toBeTruthy();
    if (!dismissible) throw new Error("related relation was not listed");

    await app.press(`label:Dismiss relation: related ${CAPTURED_TITLE}`);
    await waitForPrefix(app, "Relation dismissed");
    await waitForText(app, "related · dismissed");
    expect(hasText(app, "Second relation rationale")).toBe(true);

    stored = await freshService(seed);
    expect((await stored.getRelation(dismissible.id)).status).toBe("dismissed");
    const dismissals = await stored.listRelationDismissals({
      resourceId: main.itemId,
    });
    expect(dismissals).toMatchObject([
      {
        fromResourceId: main.itemId,
        toResourceId: second.itemId,
        relationType: "related",
        fromVersionId: main.snapshot.versionId,
      },
    ]);
  },
  60000,
);

test(
  "Relation citation activation highlights exactly its stored quote range",
  async () => {
    const { seed, main, second } = await seedPair("relation-citation");
    const mainBlock = main.snapshot.blocks.find((block) =>
      block.text.includes(CITATION_QUOTE),
    );
    const secondBlock = second.snapshot.blocks.find((block) =>
      block.text.includes(CAPTURED_TEXT),
    );
    expect(mainBlock).toBeTruthy();
    expect(secondBlock).toBeTruthy();
    if (!mainBlock || !secondBlock) throw new Error("seed blocks missing");

    const rangeOf = (block: Snapshot["blocks"][number], quote: string) => {
      const startRune = block.startRune + runeIndexOf(block.text, quote);
      expect(startRune).toBeGreaterThanOrEqual(block.startRune);
      return { startRune, endRune: startRune + runes(quote).length };
    };
    const created = await seed.service.suggestRelation({
      fromResourceId: main.itemId,
      toResourceId: second.itemId,
      relationType: "related",
      fromVersionId: main.snapshot.versionId,
      toVersionId: second.snapshot.versionId,
      rationale: "Seeded citation relation",
      citations: [
        {
          side: "from",
          versionId: main.snapshot.versionId,
          blockId: mainBlock.id,
          quote: CITATION_QUOTE,
          ...rangeOf(mainBlock, CITATION_QUOTE),
          page: mainBlock.page,
        },
        {
          side: "to",
          versionId: second.snapshot.versionId,
          blockId: secondBlock.id,
          quote: CAPTURED_TEXT,
          ...rangeOf(secondBlock, CAPTURED_TEXT),
          page: secondBlock.page,
        },
      ],
    });
    expect(created.created).toBe(true);

    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:inspector-tab-relations");
    await waitForText(app, "Seeded citation relation");
    const citedSelector =
      `id:reader-text-${mainBlock.ordinal} >> text:${CITATION_QUOTE}`;
    const neighbourSelector = `id:reader-text-${mainBlock.ordinal} >> text:OMEGA`;
    const inactive = app.spanStyle(citedSelector).backgroundColor ?? null;
    const inactiveNeighbour =
      app.spanStyle(neighbourSelector).backgroundColor ?? null;

    await app.press(`label:Show relation citation: ${CITATION_QUOTE}`);
    await waitForPrefix(app, `Showing citation: ${CITATION_QUOTE}`);
    const active = app.spanStyle(citedSelector).backgroundColor ?? null;
    expect(active).toBeTruthy();
    expect(active).not.toBe(inactive);
    expect(app.spanStyle(neighbourSelector).backgroundColor ?? null).toBe(
      inactiveNeighbour,
    );

    const stored = await freshService(seed);
    const citations = await stored.listRelationCitations({
      relationId: created.relation.id,
    });
    expect(citations.map((row) => row.quote)).toEqual([
      CITATION_QUOTE,
      CAPTURED_TEXT,
    ]);
    expect(citations[0]).toMatchObject({
      side: "from",
      versionId: main.snapshot.versionId,
      blockId: mainBlock.id,
      startRune: rangeOf(mainBlock, CITATION_QUOTE).startRune,
      endRune: rangeOf(mainBlock, CITATION_QUOTE).endRune,
    });
  },
  60000,
);

test(
  "completed discovery task suggestion appears with exact citation activation and no duplicate on replay",
  async () => {
    const { seed, main, second } = await seedPair("relations-discovery-journey");
    const mainBlock = main.snapshot.blocks.find((block) =>
      block.text.includes(CITATION_QUOTE),
    );
    const secondBlock = second.snapshot.blocks.find((block) =>
      block.text.includes(CAPTURED_TEXT),
    );
    expect(mainBlock).toBeTruthy();
    expect(secondBlock).toBeTruthy();
    if (!mainBlock || !secondBlock) throw new Error("seed blocks missing");

    const rangeOf = (block: Snapshot["blocks"][number], quote: string) => {
      const startRune = block.startRune + runeIndexOf(block.text, quote);
      return { startRune, endRune: startRune + runes(quote).length };
    };

    const submitted = await seed.service.submitTask({
      kind: "discover_relations",
      agentId: "pi",
      provider: "magpie",
      modelId: "test-model",
      language: "en",
      idempotencyKey: "relations:app-journey-1",
      contentId: main.itemId,
    });
    await seed.service.startTask({ taskId: submitted.task.id });
    const proposals = [
      {
        targetId: second.itemId,
        relationType: "related" as const,
        rationale: "Agent found a connection",
        fromVersionId: main.snapshot.versionId,
        toVersionId: second.snapshot.versionId,
        citations: [
          {
            side: "from" as const,
            versionId: main.snapshot.versionId,
            blockId: mainBlock.id,
            quote: CITATION_QUOTE,
            ...rangeOf(mainBlock, CITATION_QUOTE),
            page: mainBlock.page,
          },
          {
            side: "to" as const,
            versionId: second.snapshot.versionId,
            blockId: secondBlock.id,
            quote: CAPTURED_TEXT,
            ...rangeOf(secondBlock, CAPTURED_TEXT),
            page: secondBlock.page,
          },
        ],
      },
    ];
    const completed = await seed.service.completeRelationsTask({
      taskId: submitted.task.id,
      proposals,
    });
    expect(completed.task.state).toBe("succeeded");
    expect(completed.relations).toHaveLength(1);
    expect(completed.relations[0]).toMatchObject({
      fromResourceId: main.itemId,
      toResourceId: second.itemId,
      relationType: "related",
      status: "suggested",
      origin: "agent",
      taskId: submitted.task.id,
    });

    const replayed = await seed.service.completeRelationsTask({
      taskId: submitted.task.id,
      proposals,
    });
    expect(replayed.relations.map((row) => row.id)).toEqual([
      completed.relations[0].id,
    ]);
    expect(
      (await seed.service.listRelations({ resourceId: main.itemId })).length,
    ).toBe(1);

    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:inspector-tab-relations");
    await app.waitFor("id:find-connections-button");
    await waitForText(app, "Agent found a connection");
    expect(hasText(app, "related \u00b7 suggested")).toBe(true);
    expect(hasText(app, "\u2192 " + CAPTURED_TITLE)).toBe(true);
    expect(textCount(app, "Agent found a connection")).toBe(1);

    const citedSelector =
      "id:reader-text-" + mainBlock.ordinal + " >> text:" + CITATION_QUOTE;
    const neighbourSelector = "id:reader-text-" + mainBlock.ordinal + " >> text:OMEGA";
    const inactive = app.spanStyle(citedSelector).backgroundColor ?? null;
    const inactiveNeighbour =
      app.spanStyle(neighbourSelector).backgroundColor ?? null;

    await app.press("label:Show relation citation: " + CITATION_QUOTE);
    await waitForPrefix(app, "Showing citation: " + CITATION_QUOTE);
    const active = app.spanStyle(citedSelector).backgroundColor ?? null;
    expect(active).toBeTruthy();
    expect(active).not.toBe(inactive);
    expect(app.spanStyle(neighbourSelector).backgroundColor ?? null).toBe(
      inactiveNeighbour,
    );

    const stored = await freshService(seed);
    const listed = await stored.listRelations({ resourceId: main.itemId });
    expect(listed).toHaveLength(1);
    expect(listed[0].id).toBe(completed.relations[0].id);
  },
  60000,
);

test(
  "an Agent delete proposal shows its reason and confirming it deletes only the tag",
  async () => {
    const { seed, main } = await seedPair("tag-delete-proposal-journey");
    const tag = (await seed.service.createTag({ name: "Proposal Tag" })).tag;
    await seed.service.assignTag({ tagId: tag.id, resourceId: main.itemId });
    const submitted = await seed.service.submitTask({
      kind: "discover_relations",
      agentId: "pi",
      provider: "magpie",
      modelId: "test-model",
      language: "en",
      idempotencyKey: "relations:app-proposal-1",
      contentId: main.itemId,
    });
    await seed.service.startTask({ taskId: submitted.task.id });
    const completed = await seed.service.completeRelationsTask({
      taskId: submitted.task.id,
      proposals: [],
      tagOperations: [
        {
          kind: "delete-proposal",
          name: "proposal tag",
          reason: "Generic and unrelated to this item",
        },
      ],
    });
    expect(completed.task.state).toBe("succeeded");
    expect(
      (await (await freshService(seed)).listTags()).map((row) => row.name),
    ).toEqual(["proposal tag"]);

    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:inspector-tab-tags");
    await app.waitFor("id:tag-delete-proposals");
    await waitForText(app, "Tag deletion proposals");
    await waitForText(app, "Delete tag proposal tag?");
    await waitForText(app, "Generic and unrelated to this item");
    const preserved = await freshService(seed);
    expect((await preserved.listTags()).map((row) => row.name)).toEqual([
      "proposal tag",
    ]);
    expect(
      (await preserved.listTagAssignments({ resourceId: main.itemId })).length,
    ).toBe(1);

    await app.press("label:Confirm deleting tag: proposal tag");
    await waitForPrefix(app, "Tag deleted: proposal tag");
    await app.waitUntil(() => !hasText(app, "proposal tag"), {
      timeout: 10000,
    });
    await app.waitUntil(() => app.layout("id:tag-delete-proposals") === null, {
      timeout: 10000,
    });
    const stored = await freshService(seed);
    expect(await stored.listTags()).toEqual([]);
    expect(await stored.listTagDeleteProposals()).toEqual([]);
    expect(
      (await stored.listTagAssignments({ resourceId: main.itemId })).length,
    ).toBe(0);
    expect(hasText(app, PARA0)).toBe(true);
    expect((await stored.readerSnapshot(main.itemId)).blocks.length).toBeGreaterThan(0);
  },
  60000,
);

test(
  "an Agent delete proposal shows a renamed tag's current name and keeps the stored name",
  async () => {
    const { seed, main } = await seedPair("tag-proposal-rename");
    const tag = (await seed.service.createTag({ name: "Stale Proposal" })).tag;
    await seed.service.assignTag({ tagId: tag.id, resourceId: main.itemId });
    const submitted = await seed.service.submitTask({
      kind: "discover_relations",
      agentId: "pi",
      provider: "magpie",
      modelId: "test-model",
      language: "en",
      idempotencyKey: "relations:app-proposal-rename",
      contentId: main.itemId,
    });
    await seed.service.startTask({ taskId: submitted.task.id });
    const completed = await seed.service.completeRelationsTask({
      taskId: submitted.task.id,
      proposals: [],
      tagOperations: [
        {
          kind: "delete-proposal",
          name: "stale proposal",
          reason: "Generic and unrelated to this item",
        },
      ],
    });
    expect(completed.tagOperations[0].proposal).toMatchObject({
      tagId: tag.id,
      tagName: "stale proposal",
      resolvedAtMs: null,
    });

    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:inspector-tab-tags");
    await waitForText(app, "Delete tag stale proposal?");
    await app.press("label:Rename tag: stale proposal");
    await app.waitFor("id:tag-rename-editor");
    await app.keyboard.press("mod+a");
    await app.type("label:Rename tag to", "Fresh Proposal");
    await app.press("id:tag-rename-save-button");
    await waitForPrefix(app, "Tag renamed: fresh proposal");
    await waitForText(app, "Delete tag fresh proposal?");
    expect(hasText(app, "Delete tag stale proposal?")).toBe(false);

    let stored = await freshService(seed);
    let proposals = await stored.listTagDeleteProposals();
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      tagId: tag.id,
      tagName: "stale proposal",
      resolvedAtMs: null,
    });

    await app.press("label:Confirm deleting tag: fresh proposal");
    await waitForPrefix(app, "Tag deleted: fresh proposal");
    expect(hasText(app, "Tag deleted: stale proposal")).toBe(false);
    stored = await freshService(seed);
    expect(await stored.listTags()).toEqual([]);
    proposals = await stored.listTagDeleteProposals({ openOnly: false });
    expect(proposals).toHaveLength(1);
    expect(proposals[0].resolvedAtMs).not.toBeNull();
  },
  60000,
);
