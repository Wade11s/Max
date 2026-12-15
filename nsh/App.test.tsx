import { expect, open, test, type AccessibilityNode } from "nsh/test";
import { mkdir, readdir, rmdir, unlink, writeFile } from "fs/promises";
import type { Fetched } from "./src/core/ingest";
import { ReaderService } from "./src/core/service";
import { GenerationStore } from "./src/core/store";
import { makeSyntheticPdf, runeIndexOf } from "./src/core/test-fixtures";
import type { ReadingCommandInput } from "./src/api/types";

const PARA0 =
  "ALPHA marker 🙂 beta 中文 gamma delta citation target OMEGA.";
const PARA1 =
  "Second paragraph stays plain for pointer and keyboard selection. Its additional words make this a complete article fixture rather than a fragment, so extraction can exercise the normal quality gate while every sentence remains original generated test content.";
const MAIN_TITLE = "NSH slice one fixture";
const MAIN_URL = "https://example.com/selection-probe";
const CAPTURED_TEXT = "Captured article body text for the reader.";
const CAPTURED_TITLE = "Captured article";
const CAPTURED_URL = "https://example.com/captured";
const RECOMMENDED_TEXT = "Recommended article body text.";
const RECOMMENDED_TITLE = "Recommended article";
const RECOMMENDED_URL = "https://example.com/recommended";
const FIXTURE_CAPTURE_URL =
  "http://127.0.0.1:8934/article?case=captured";
const FIXTURE_CAPTURE_TITLE = "NSH slice one fixture case captured";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const WEEK_MS = 7 * DAY_MS;
const ENV_DATA_DIR = process.env.MAX_READER_DATA_DIR;

const runes = (text: string): string[] => Array.from(text);

type Snapshot = Awaited<ReturnType<ReaderService["readerSnapshot"]>>;
type Block = Snapshot["blocks"][number];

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
  [RECOMMENDED_URL, fixtureHtml(RECOMMENDED_TITLE, RECOMMENDED_TEXT)],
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
      `refusing to reset MAX_READER_DATA_DIR ${root}: it holds a library store without the App.test root marker; point MAX_READER_DATA_DIR at a dedicated scratch test root`,
    );
  }
  for (const entry of entries) {
    if (STORE_ENTRIES.includes(entry)) {
      await deleteEntry(`${root}/${entry}`);
    }
  }
  await mkdir(root, { recursive: true });
  if (!hasMarker) {
    await writeFile(`${root}/${ROOT_MARKER}`, `app-test ${label}\n`);
  }
}

async function makeSeed(label: string): Promise<Seed> {
  if (ENV_DATA_DIR === undefined || ENV_DATA_DIR === "") {
    throw new Error(
      "MAX_READER_DATA_DIR must be set to a dedicated isolated App.test root; refusing to fall back to the real home",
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

async function commandAt(
  seed: Seed,
  input: ReadingCommandInput,
  atMs: number,
): Promise<Snapshot> {
  seed.nowRef.now = atMs;
  return seed.service.readingCommand(input);
}

async function freshService(seed: Seed): Promise<ReaderService> {
  const service = new ReaderService({ fetcher: fixtureFetcher });
  await service.open(seed.root);
  return service;
}

async function freshSnapshot(
  seed: Seed,
  itemId: string,
): Promise<Snapshot> {
  return (await freshService(seed)).readerSnapshot(itemId);
}

async function storedState(seed: Seed) {
  const store = new GenerationStore(seed.root);
  await store.open();
  return store.state;
}

async function seedRecommendation(
  seed: Seed,
  contentId: string,
  taskContentId: string,
  id: string,
  reason: string,
  atMs: number,
): Promise<void> {
  const task = (
    await seed.service.submitTask({
      kind: "discover_relations",
      agentId: "pi",
      provider: "magpie",
      modelId: "test-model",
      language: "en",
      idempotencyKey: `recommendation-${id}`,
      contentId: taskContentId,
    })
  ).task;
  const store = new GenerationStore(seed.root);
  await store.open();
  await store.transact((draft) => {
    draft.readingRecommendations = [
      ...(draft.readingRecommendations ?? []),
      {
        id,
        contentId,
        taskId: task.id,
        reason,
        status: "suggested",
        createdAtMs: atMs,
        dismissedAtMs: null,
      },
    ];
  });
}

async function seedMain(
  label: string,
  options: { citation?: boolean; boundedExtras?: number } = {},
): Promise<{ seed: Seed; main: SeededItem; base: number }> {
  const seed = await makeSeed(label);
  const base = Date.now();
  const extras = options.boundedExtras ?? 0;
  for (let index = 1; index <= extras; index++) {
    const nn = String(index).padStart(2, "0");
    const url = `https://example.com/bounded/${nn}`;
    PAGES.set(
      url,
      fixtureHtml(`Bounded fixture ${nn}`, `Bounded fixture ${nn} body text.`),
    );
    await captureAt(seed, url, base - (extras - index + 2) * 60_000);
  }
  const main = await captureAt(seed, MAIN_URL, base);
  if (options.citation === true) {
    const block = main.snapshot.blocks[0];
    const start = block.startRune + runeIndexOf(block.text, "citation target");
    expect(start).toBeGreaterThanOrEqual(block.startRune);
    await seed.service.saveAgentCitation({
      itemId: main.itemId,
      versionId: main.snapshot.versionId,
      blockId: block.id,
      startRune: start,
      endRune: start + runes("citation target").length,
      claimText: "Seeded fixture citation",
    });
  }
  return { seed, main, base };
}

const quoteOf = (block: Block, startRune: number, endRune: number): string =>
  runes(block.text)
    .slice(startRune - block.startRune, endRune - block.startRune)
    .join("");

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
const waitForText = async (app: OpenedApp, text: string): Promise<void> => {
  await app.waitUntil(() => hasText(app, text), { timeout: 10000 });
};
const waitForPrefix = async (app: OpenedApp, prefix: string): Promise<void> => {
  await app.waitUntil(() => hasPrefix(app, prefix), { timeout: 10000 });
};

function flatten(node: AccessibilityNode | null, out: AccessibilityNode[]): void {
  if (!node) return;
  out.push(node);
  for (const child of node.children) flatten(child, out);
}

test(
  "wide layout, bounded list, reader blocks, citation paints only when active",
  async () => {
    const { seed, main } = await seedMain("wide", {
      citation: true,
      boundedExtras: 31,
    });
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    expect(seed.root.length).toBeGreaterThan(0);
    const report = await new ReaderService({
      fetcher: fixtureFetcher,
    }).open(seed.root);
    expect(report.dataDir).toBe(seed.root);
    expect(report.schemaVersion).toBe(1);
    expect(app.layout("id:left-pane")?.width).toBe(216);
    expect(app.layout("id:details-pane")?.width).toBe(344);
    expect((app.layout("id:main-pane")?.width ?? 0) > 500).toBe(true);
    expect(hasText(app, MAIN_TITLE)).toBe(true);
    expect(hasText(app, main.title)).toBe(true);
    expect(app.texts().some((t) => t.includes("Version 1"))).toBe(true);
    await app.press("id:nav-library-button");
    expect(hasText(app, "Bounded fixture 31")).toBe(true);
    expect(hasText(app, "Bounded fixture 02")).toBe(false);
    expect(hasText(app, "Bounded fixture 01")).toBe(false);
    await app.press(`id:open-item-${main.itemId}`);
    await waitForText(app, PARA0);

    const citedSelector = "id:reader-text-0 >> text:citation target";
    const inactive = app.spanStyle(citedSelector).backgroundColor ?? null;
    await app.press("id:agent-citation-0");
    await waitForPrefix(app, "Showing citation: citation target");
    const active = app.spanStyle(citedSelector).backgroundColor ?? null;
    expect(active).toBeTruthy();
    expect(active).not.toBe(inactive);
  },
  60000,
);

test(
  "pointer selection saves a rune range with no quote in the input",
  async () => {
    const { seed, main } = await seedMain("pointer");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    const width = app.layout("id:reader-text-0")?.width ?? 0;
    expect(width).toBeGreaterThan(0);
    await app.drag("id:reader-text-0", { x: Math.round(width * 0.25) });
    await app.waitUntil(() => app.layout("id:selection-toolbar") !== null, {
      timeout: 10000,
    });
    await app.press("id:save-selection-button");
    await waitForPrefix(app, "Selection saved");
    const stored = await freshSnapshot(seed, main.itemId);
    expect(stored.passages.length).toBe(1);
    const passage = stored.passages[0];
    expect(passage.versionId).toBe(main.snapshot.versionId);
    expect(passage.startRune).toBeLessThan(passage.endRune);
    const block = main.snapshot.blocks.find(
      (candidate) => candidate.id === passage.blockId,
    );
    expect(block).toBeTruthy();
    if (block) {
      expect(passage.startRune).toBeGreaterThanOrEqual(block.startRune);
      expect(passage.endRune).toBeLessThanOrEqual(block.endRune);
      expect(passage.quote).toBe(
        quoteOf(block, passage.startRune, passage.endRune),
      );
    }
    await app.waitUntil(() => app.shows("id:saved-selection-0"), {
      timeout: 10000,
    });
  },
  60000,
);

test(
  "keyboard select-all crosses blocks and saves exact emoji rune ranges",
  async () => {
    const { seed, main } = await seedMain("select-all");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.drag("id:reader-text-0", { x: 30 });
    await app.keyboard.press("mod+a");
    await app.waitUntil(() => app.layout("id:selection-toolbar") !== null, {
      timeout: 10000,
    });
    await app.press("id:save-selection-button");
    await waitForPrefix(app, "Selection saved in 2 paragraphs");
    const blocks = main.snapshot.blocks;
    expect(blocks.length).toBe(2);
    expect(blocks[0].text).toBe(PARA0);
    expect(blocks[1].text).toBe(PARA1);
    const stored = await freshSnapshot(seed, main.itemId);
    const passages = [...stored.passages]
      .sort((a, b) => a.startRune - b.startRune)
      .map((passage) => ({
        versionId: passage.versionId,
        blockId: passage.blockId,
        startRune: passage.startRune,
        endRune: passage.endRune,
        quote: passage.quote,
      }));
    expect(passages).toEqual([
      {
        versionId: main.snapshot.versionId,
        blockId: blocks[0].id,
        startRune: 0,
        endRune: runes(PARA0).length,
        quote: PARA0,
      },
      {
        versionId: main.snapshot.versionId,
        blockId: blocks[1].id,
        startRune: runes(PARA0).length + 2,
        endRune: runes(PARA0).length + 2 + runes(PARA1).length,
        quote: PARA1,
      },
    ]);
  },
  60000,
);

test(
  "capture dialog closes on Escape, focus returns to Capture, submit captures",
  async () => {
    const { seed, main } = await seedMain("capture");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:capture-button");
    await waitForText(app, "Capture a URL");
    await app.type("label:URL", FIXTURE_CAPTURE_URL);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !hasText(app, "Capture a URL"), {
      timeout: 10000,
    });
    await app.keyboard.press("enter");
    await waitForText(app, "Capture a URL");
    await app.press("id:capture-cancel-button");
    await app.waitUntil(() => !hasText(app, "Capture a URL"), {
      timeout: 10000,
    });

    await app.press("id:capture-button");
    await waitForText(app, "Capture a URL");
    await app.keyboard.press("mod+a");
    await app.keyboard.press("backspace");
    await app.type("label:URL", FIXTURE_CAPTURE_URL);
    await app.press("id:capture-submit-button");
    await waitForPrefix(app, `Captured: ${FIXTURE_CAPTURE_TITLE}`);
    await waitForText(app, FIXTURE_CAPTURE_TITLE);
    const listed = await (await freshService(seed)).listItems();
    const captured = listed.find(
      (item) => item.canonicalUrl === FIXTURE_CAPTURE_URL,
    );
    expect(captured).toBeTruthy();
    expect(captured?.title).toBe(FIXTURE_CAPTURE_TITLE);
    expect(captured?.id).not.toBe(main.itemId);
  },
  60000,
);

test(
  "narrow layout uses the 344pt details overlay and resizes both ways",
  async () => {
    const { seed } = await seedMain("narrow");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.setViewport(1000, 900);
    await app.waitUntil(
      () =>
        app.layout("id:details-pane") === null &&
        app.layout("id:left-pane")?.width === 216,
      { timeout: 10000 },
    );
    await app.press("id:details-button");
    await app.waitUntil(
      () => app.layout("id:details-overlay")?.width === 344,
      { timeout: 10000 },
    );
    expect(hasPrefix(app, "Showing citation")).toBe(false);
    await app.press("id:close-details-button");
    await app.waitUntil(() => app.layout("id:details-overlay") === null, {
      timeout: 10000,
    });
    await app.setViewport(1440, 900);
    await app.waitUntil(
      () => app.layout("id:details-pane")?.width === 344,
      { timeout: 10000 },
    );
  },
  60000,
);

test(
  "saving as Agent citation persists, activates, and survives reopen",
  async () => {
    const { seed, main } = await seedMain("agent-citation", {
      citation: true,
    });
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    const width = app.layout("id:reader-text-0")?.width ?? 0;
    await app.drag("id:reader-text-0", { x: Math.max(30, Math.round(width * 0.15)) });
    await app.waitUntil(() => app.layout("id:selection-toolbar") !== null, {
      timeout: 10000,
    });
    await app.press("id:save-agent-citation-button");
    await waitForPrefix(app, "Agent citation saved:");
    const stored = await freshSnapshot(seed, main.itemId);
    expect(stored.agentCitations.length).toBe(2);
    const saved = stored.agentCitations[0];
    expect(saved.quote).not.toBe("citation target");
    const block = main.snapshot.blocks.find(
      (candidate) => candidate.id === saved.blockId,
    );
    expect(block).toBeTruthy();
    if (block) {
      expect(saved.quote).toBe(
        quoteOf(block, saved.startRune, saved.endRune),
      );
      const status = app
        .texts()
        .find((text) => text.startsWith("Agent citation saved:"));
      expect(status).toBe(
        `Agent citation saved: User-saved citation (paragraph ${block.ordinal + 1}, runes ${saved.startRune}-${saved.endRune})`,
      );
    }

    await app.press("id:agent-citation-0");
    await waitForPrefix(app, `Showing citation: ${saved.quote}`);
    app.dispose();

    const reopened = await openApp(seed.root);
    await waitForText(reopened, PARA0);
    await reopened.waitUntil(() => reopened.shows("id:agent-citation-0"), {
      timeout: 10000,
    });
    await reopened.press("id:agent-citation-0");
    await waitForPrefix(reopened, `Showing citation: ${saved.quote}`);
  },
  60000,
);

test(
  "accessibility roles name the controls, header, and dialog",
  async () => {
    const { seed } = await seedMain("accessibility");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    const nodes: AccessibilityNode[] = [];
    flatten(app.accessibility(), nodes);
    expect(
      nodes.some((n) => n.role === "button" && n.name === "Capture"),
    ).toBe(true);
    expect(
      nodes.some(
        (n) => n.role === "header" && n.name === MAIN_TITLE,
      ),
    ).toBe(true);

    await app.press("id:capture-button");
    await waitForText(app, "Capture a URL");
    const dialogNodes: AccessibilityNode[] = [];
    flatten(app.accessibility(), dialogNodes);
    expect(
      dialogNodes.some(
        (n) => n.role === "dialog" && n.name === "Capture a URL",
      ),
    ).toBe(true);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !hasText(app, "Capture a URL"), {
      timeout: 10000,
    });
  },
  60000,
);

test(
  "boot and snapshot refresh send no open; explicit selection sends exactly one",
  async () => {
    const { seed, main } = await seedMain("boot-open");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    const before = (await storedState(seed)).readingEvents.filter(
      (event) => event.contentId === main.itemId,
    );
    expect(before).toEqual([]);
    const beforeItem = (await freshSnapshot(seed, main.itemId)).item;
    expect(beforeItem.readingState).toBe("unread");
    expect(beforeItem.lastOpenedAtMs).toBeNull();
    await app.press("id:nav-library-button");
    await app.press(`id:open-item-${main.itemId}`);
    await waitForPrefix(app, `Opened: ${MAIN_TITLE}`);
    const afterItem = (await freshSnapshot(seed, main.itemId)).item;
    expect(afterItem.readingState).toBe("reading");
    expect(afterItem.lastOpenedAtMs).not.toBeNull();
    expect(afterItem.triagedAtMs).not.toBeNull();
    const after = (await storedState(seed)).readingEvents.filter(
      (event) => event.contentId === main.itemId,
    );
    expect(after.map((event) => event.kind)).toEqual(["open"]);
  },
  60000,
);

test("Inbox, Notes and Library selection use read-only projections", async () => {
  const { seed, main } = await seedMain("overview-pages");
  await seed.service.saveNote({
    contentId: main.itemId,
    title: "Overview note",
    markdown: "A note visible across the Library.",
    expectedRevision: null,
  });
  const app = await openApp(seed.root);
  await waitForText(app, PARA0);

  await app.press("id:nav-inbox-button");
  await app.waitFor("id:inbox-view");
  await app.press(`id:item-${main.itemId}`);
  expect((await freshSnapshot(seed, main.itemId)).item.readingState).toBe("unread");

  await app.press("id:nav-notes-button");
  await app.waitFor("id:notes-overview");
  await waitForText(app, "Overview note");
  await waitForText(app, "A note visible across the Library.");
  expect(app.texts().some((text) => text.includes(main.title))).toBe(true);

  await app.press("id:nav-library-button");
  await app.waitFor("id:library-view");
  await app.press(`id:item-${main.itemId}`);
  expect((await freshSnapshot(seed, main.itemId)).item.readingState).toBe("unread");
  await app.press(`id:open-item-${main.itemId}`);
  await waitForPrefix(app, `Opened: ${main.title}`);
  expect((await freshSnapshot(seed, main.itemId)).item.readingState).toBe("reading");
}, 60000);

test("inspector tabs isolate tasks and reset to Summary on item changes", async () => {
  const { seed } = await seedMain("inspector-tabs", { boundedExtras: 1 });
  const app = await openApp(seed.root);
  await waitForText(app, PARA0);
  await app.press("id:inspector-tab-relations");
  await app.waitFor("id:relations-panel");
  expect(app.layout("id:agent-panel")).toBeNull();

  const other = (await (await freshService(seed)).listItems()).find(
    (item) => item.title === "Bounded fixture 01",
  );
  expect(other).toBeTruthy();
  await app.press("id:nav-library-button");
  await app.press(`id:item-${other!.id}`);
  await app.waitFor("id:agent-panel");
  expect(app.layout("id:relations-panel")).toBeNull();

  await app.press("id:inspector-tab-notes");
  await app.waitFor("id:notes-panel");
  expect(app.layout("id:agent-panel")).toBeNull();
  await app.press("id:inspector-tab-summary");
  await app.waitFor("id:agent-panel");
  expect(app.layout("id:notes-panel")).toBeNull();
}, 60000);

test(
  "reading controls send finish, reopen, archive, shortlist, plan and triage",
  async () => {
    const seed = await makeSeed("reading-controls");
    const base = Date.now();
    const main = await captureAt(seed, MAIN_URL, base - 3 * 60_000);
    await commandAt(
      seed,
      { itemId: main.itemId, action: "open" },
      base - 2 * 60_000,
    );
    await commandAt(
      seed,
      { itemId: main.itemId, action: "progress", progressBps: 2500 },
      base - 60_000,
    );
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.waitUntil(() => app.layout("id:reading-controls") !== null, {
      timeout: 10000,
    });
    expect(hasText(app, "reading · 25% read")).toBe(true);
    await app.press("id:reading-more-button");

    await app.press("id:reading-finish-read-button");
    await waitForPrefix(app, "Finished: read");
    await app.press("id:reading-reopen-button");
    await waitForPrefix(app, "Reopened");
    await app.press("id:reading-finish-skimmed-button");
    await waitForPrefix(app, "Finished: skimmed");
    await app.press("id:reading-reopen-button");
    await waitForPrefix(app, "Reopened");

    await app.press("id:reading-archive-button");
    await waitForPrefix(app, "Archived");
    await app.press("id:reading-archive-button");
    await waitForPrefix(app, "Unarchived");
    await app.press("id:reading-shortlist-button");
    await waitForPrefix(app, "Shortlisted");

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    await app.press("id:reading-plan-button");
    await waitForPrefix(app, "Planned for today");
    const planned = await freshSnapshot(seed, main.itemId);
    expect(planned.item.plannedForMs).toBe(startOfToday.getTime());
    await app.press("id:reading-plan-button");
    await waitForPrefix(app, "Plan cleared");

    await app.press("id:reading-triage-button");
    await waitForPrefix(app, "Triaged");

    const events = (await storedState(seed)).readingEvents.filter(
      (event) => event.contentId === main.itemId,
    );
    expect(events.map((event) => event.kind)).toEqual([
      "open",
      "progress",
      "finish",
      "reopen",
      "finish",
      "reopen",
      "archive",
      "archive",
      "shortlist",
      "plan",
      "plan",
      "triage",
    ]);
    expect(
      events
        .filter((event) => event.kind === "finish")
        .map((event) => event.completionKind),
    ).toEqual(["read", "skimmed"]);
    const stored = await freshSnapshot(seed, main.itemId);
    expect(stored.item.readingState).toBe("reading");
    expect(stored.item.archivedAtMs).toBeNull();
    expect(stored.item.shortlistedAtMs).not.toBeNull();
    expect(stored.item.plannedForMs).toBeNull();
    expect(stored.item.triagedAtMs).not.toBeNull();
  },
  60000,
);

async function driveNoteToRevisionTwo(
  app: OpenedApp,
  seed: Seed,
  itemId: string,
): Promise<string> {
  await app.keyboard.press("mod+a");
  await app.waitUntil(() => app.layout("id:selection-toolbar") !== null, {
    timeout: 10000,
  });
  await app.press("id:save-selection-button");
  await waitForPrefix(app, "Selection saved");
  await app.press("id:saved-selection-0");
  await waitForPrefix(app, "Showing citation:");
  await app.press("id:inspector-tab-notes");
  await app.press("id:note-from-selection-button");
  await app.waitFor("id:note-editor");
  await app.type("label:Note title", "Native note");
  await app.type("label:Markdown", "First native revision");
  await app.press("id:note-save-button");
  await waitForPrefix(app, "Note saved");
  await waitForText(app, "Native note");
  expect(hasText(app, "Revision 1 · 1 source link")).toBe(true);

  await app.press("id:note-edit-0");
  await app.waitFor("id:note-editor");
  await app.keyboard.press("mod+a");
  await app.type("label:Note title", "Native note edited");
  await app.press("id:note-save-button");
  await waitForPrefix(app, "Note updated");
  await waitForText(app, "Native note edited");
  expect(hasText(app, "Revision 2 · 1 source link")).toBe(true);

  const stored = await (await freshService(seed)).notesSnapshot(itemId);
  expect(stored.notes.length).toBe(1);
  return stored.notes[0].id;
}

test(
  "Notes create, link a passage, and edit with revisions",
  async () => {
    const { seed, main } = await seedMain("notes");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    const noteId = await driveNoteToRevisionTwo(app, seed, main.itemId);
    const stored = await (await freshService(seed)).notesSnapshot(
      main.itemId,
    );
    expect(stored.notes[0].id).toBe(noteId);
    expect(stored.notes[0].title).toBe("Native note edited");
    expect(stored.notes[0].revision).toBe(2);
    expect(stored.links.length).toBe(1);
    const snapshot = await freshSnapshot(seed, main.itemId);
    expect(stored.links[0].noteId).toBe(noteId);
    expect(stored.links[0].contentId).toBe(main.itemId);
    expect(stored.links[0].kind).toBe("passage");
    expect(stored.links[0].quote).toBe(snapshot.passages[0].quote);
    expect(stored.links[0].startRune).toBe(snapshot.passages[0].startRune);
    expect(stored.links[0].endRune).toBe(snapshot.passages[0].endRune);
    expect(stored.links[0].blockId).toBe(snapshot.passages[0].blockId);
  },
  60000,
);

// BLOCKED: the service conflict path is covered in reading-notes.test.tsx;
// this journey needs a second writer while the app holds the editor open.
test.skip(
  "BLOCKED Notes stale revision rejects in the editor after an external write",
  async () => {
    const { seed, main } = await seedMain("notes-stale");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    const noteId = await driveNoteToRevisionTwo(app, seed, main.itemId);
    await app.press("id:note-edit-0");
    await app.waitFor("id:note-editor");
    const external = await freshService(seed);
    await external.saveNote({
      noteId,
      contentId: main.itemId,
      title: "External revision",
      markdown: "Written elsewhere",
      expectedRevision: 2,
    });
    await app.keyboard.press("mod+a");
    await app.type("label:Note title", "Stale revision");
    await app.press("id:note-save-button");
    await waitForPrefix(app, "conflict: note revision conflict: expected 2, current 3");
    expect(app.layout("id:note-editor")).not.toBeNull();
    const stored = await (await freshService(seed)).notesSnapshot(
      main.itemId,
    );
    expect(stored.notes[0].title).toBe("External revision");
    expect(stored.notes[0].revision).toBe(3);
  },
  60000,
);

test(
  "Today moves, hides and unhides entries",
  async () => {
    const seed = await makeSeed("today");
    const base = Date.now();
    const second = await captureAt(seed, CAPTURED_URL, base - 2 * DAY_MS);
    await commandAt(
      seed,
      { itemId: second.itemId, action: "open" },
      base - 2 * DAY_MS + HOUR_MS,
    );
    const main = await captureAt(seed, MAIN_URL, base - DAY_MS);
    await commandAt(
      seed,
      { itemId: main.itemId, action: "open" },
      base - HOUR_MS,
    );
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:nav-today-button");
    await app.waitUntil(
      () => app.layout(`id:today-open-${main.itemId}`) !== null,
      { timeout: 10000 },
    );
    expect(hasText(app, "2 minutes · 2 items")).toBe(true);
    await app.waitFor("id:today-week-strip");
    expect(hasText(app, "Stale after 30 days")).toBe(true);
    // The app-drawn title bar takes vertical space, so the second row can sit
    // below the fold. Assert the row exists, not that it is measured on screen.
    await app.waitFor(`id:today-open-${second.itemId}`);

    await app.press("id:today-reorder-button");
    await app.press(`id:today-move-down-${main.itemId}`);
    await app.waitUntil(
      () => {
        const nodes: AccessibilityNode[] = [];
        flatten(app.accessibility(), nodes);
        return nodes.some(
          (n) =>
            n.role === "button" &&
            n.name === `Move ${MAIN_TITLE} down` &&
            n.disabled,
        );
      },
      { timeout: 10000 },
    );
    const moved = await (await freshService(seed)).todaySnapshot();
    expect(moved.entries.map((entry) => entry.item.id)).toEqual([
      second.itemId,
      main.itemId,
    ]);

    await app.press(`id:today-hide-${second.itemId}`);
    await app.waitUntil(
      () => app.layout(`id:today-unhide-${second.itemId}`) !== null,
      { timeout: 10000 },
    );
    await waitForText(app, "1 minute · 1 item");
    await app.press(`id:today-unhide-${second.itemId}`);
    await app.waitUntil(
      () => app.layout(`id:today-open-${second.itemId}`) !== null,
      { timeout: 10000 },
    );
    await waitForText(app, "2 minutes · 2 items");
    const restored = await (await freshService(seed)).todaySnapshot();
    expect(restored.entries.map((entry) => entry.item.id)).toEqual([
      second.itemId,
      main.itemId,
    ]);
    expect(restored.hidden).toEqual([]);
  },
  60000,
);

test(
  "Today shows a suggested Agent recommendation and opens it",
  async () => {
    const { seed, main, base } = await seedMain("today-recommendation");
    const recommended = await captureAt(seed, RECOMMENDED_URL, base - DAY_MS);
    await seedRecommendation(
      seed,
      recommended.itemId,
      main.itemId,
      "rc_today00000000000000000001",
      "Worth reading next",
      base,
    );
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:nav-today-button");
    await app.waitFor(`id:today-recommendation-${recommended.itemId}`);
    expect(hasText(app, "Recommendations")).toBe(true);
    expect(app.texts().some((t) => t.includes("Worth reading next"))).toBe(true);
    await app.press(`id:today-recommendation-${recommended.itemId}`);
    await waitForText(app, RECOMMENDED_TEXT);
    await waitForPrefix(app, `Opened: ${RECOMMENDED_TITLE}`);
  },
  60000,
);

test(
  "Today dismisses a suggested Agent recommendation",
  async () => {
    const { seed, main, base } = await seedMain("today-dismiss");
    const recommended = await captureAt(seed, RECOMMENDED_URL, base - DAY_MS);
    await seedRecommendation(
      seed,
      recommended.itemId,
      main.itemId,
      "rc_today00000000000000000002",
      "Dismiss me",
      base,
    );
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:nav-today-button");
    await app.waitFor("id:today-dismiss-rc_today00000000000000000002");
    await app.press("id:today-dismiss-rc_today00000000000000000002");
    await app.waitUntil(
      () => app.layout(`id:today-recommendation-${recommended.itemId}`) === null,
      { timeout: 10000 },
    );
    const state = await storedState(seed);
    expect(state.readingRecommendations?.[0]?.status).toBe("dismissed");
    expect(state.readingRecommendations?.[0]?.dismissedAtMs).not.toBeNull();
  },
  60000,
);

test(
  "Timeline acquisition groups by week and day; completion pages and opens history",
  async () => {
    const seed = await makeSeed("timeline");
    const base = Date.now();
    const main = await captureAt(seed, MAIN_URL, base - DAY_MS);
    for (let index = 0; index <= 100; index++) {
      const atMs = base - 2 * HOUR_MS + index * 60_000;
      await commandAt(
        seed,
        {
          itemId: main.itemId,
          action: "finish",
          completionKind: index % 2 === 0 ? "read" : "skimmed",
        },
        atMs,
      );
      if (index < 100) {
        await commandAt(
          seed,
          { itemId: main.itemId, action: "reopen" },
          atMs,
        );
      }
    }
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:nav-timeline-button");
    await app.waitUntil(
      () => app.layout(`id:timeline-item-${main.itemId}`) !== null,
      { timeout: 10000 },
    );
    expect(app.texts().some((t) => t.startsWith("Week of "))).toBe(true);

    await app.press("id:timeline-completion-button");
    await app.waitUntil(
      () => app.layout("id:timeline-history-0") !== null,
      { timeout: 10000 },
    );
    expect(app.layout("id:timeline-load-more-button")).toBeTruthy();
    await app.press("id:timeline-load-more-button");
    await app.waitUntil(
      () => app.layout("id:timeline-history-100") !== null,
      { timeout: 10000 },
    );

    await app.press("id:timeline-history-100");
    await waitForText(app, PARA0);
    await waitForPrefix(app, `Opened: ${MAIN_TITLE}`);
    const stored = await freshSnapshot(seed, main.itemId);
    expect(stored.item.lastOpenedAtMs).not.toBeNull();
  },
  120000,
);

function mondayUtcMs(ms: number): number {
  const date = new Date(ms);
  const day = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
  const daysFromMonday = (new Date(day).getUTCDay() + 6) % 7;
  return day - daysFromMonday * DAY_MS;
}

function shortDayLabelForTest(ms: number): string {
  const date = new Date(ms);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${months[date.getMonth()]} ${date.getDate()}`;
}

test(
  "Insights data tables match the snapshot",
  async () => {
    const seed = await makeSeed("insights");
    const base = Date.now();
    const older = await captureAt(seed, CAPTURED_URL, base - 70 * DAY_MS);
    await commandAt(
      seed,
      {
        itemId: older.itemId,
        action: "finish",
        completionKind: "read",
      },
      base - 69 * DAY_MS,
    );
    const middle = await captureAt(seed, RECOMMENDED_URL, base - 30 * DAY_MS);
    await commandAt(
      seed,
      {
        itemId: middle.itemId,
        action: "finish",
        completionKind: "skimmed",
      },
      base - 29 * DAY_MS,
    );
    await captureAt(seed, MAIN_URL, base - DAY_MS);
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:nav-insights-button");
    await app.waitUntil(() => app.layout("id:insights-chart") !== null, {
      timeout: 10000,
    });
    expect(hasText(app, "You saved 3 and finished 2 over 12 weeks.")).toBe(true);
    expect(hasText(app, "Over 90 days")).toBe(true);
    expect(app.layout("id:insights-weeks-table")).toBeTruthy();
    expect(app.layout("id:insights-ages-table")).toBeTruthy();
    const currentWeek = mondayUtcMs(Date.now());
    expect(hasText(app, shortDayLabelForTest(currentWeek - 11 * WEEK_MS))).toBe(
      true,
    );
    expect(hasText(app, shortDayLabelForTest(currentWeek))).toBe(true);
  },
  60000,
);

test(
  "App shortcuts open Capture, shortlist, archive and Agent",
  async () => {
    const { seed, main } = await seedMain("shortcuts");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);

    await app.keyboard.press("mod+n");
    await waitForText(app, "Capture a URL");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !hasText(app, "Capture a URL"), { timeout: 10000 });

    await app.keyboard.press("mod+shift+s");
    await waitForPrefix(app, "Shortlisted");
    const shortlisted = await freshSnapshot(seed, main.itemId);
    expect(shortlisted.item.shortlistedAtMs).not.toBeNull();

    await app.keyboard.press("mod+shift+a");
    await waitForPrefix(app, "Archived");
    const archived = await freshSnapshot(seed, main.itemId);
    expect(archived.item.archivedAtMs).not.toBeNull();

    await app.keyboard.press("mod+shift+g");
    await app.waitFor("id:agent-view");
  },
  60000,
);

async function typeWithKeyboard(app: OpenedApp, text: string): Promise<void> {
  for (const ch of text) {
    await app.keyboard.press(ch === "-" ? "minus" : ch === " " ? "space" : ch);
  }
}

test(
  "mod+f opens Library and focuses Search; typed query filters URL metadata and resets paging",
  async () => {
    const { seed } = await seedMain("search-shortcut", { boundedExtras: 34 });
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:nav-today-button");
    await app.waitFor("id:today-scroll");

    await app.keyboard.press("mod+f");
    await app.waitFor("id:library-search-input");
    expect(app.layout("id:today-scroll")).toBeNull();
    await typeWithKeyboard(app, "selection-probe");
    expect(app.value("id:library-search-input")).toBe("selection-probe");
    await app.waitUntil(() => !hasText(app, "Bounded fixture 31"), {
      timeout: 10000,
    });
    expect(hasText(app, "Bounded fixture 01")).toBe(false);

    await app.clear("id:library-search-input");
    await app.waitFor("id:library-load-more");
    await app.waitUntil(() => hasText(app, "Bounded fixture 31"), {
      timeout: 10000,
    });
    await app.press("id:library-load-more");
    await app.waitUntil(() => hasText(app, "Bounded fixture 01"), {
      timeout: 10000,
    });

    await app.type("label:Search", "Bounded fixture 01");
    await app.waitUntil(
      () =>
        hasText(app, "Bounded fixture 01") &&
        !hasText(app, "Bounded fixture 02") &&
        app.layout("id:library-load-more") === null,
      { timeout: 10000 },
    );
    expect(app.value("id:library-search-input")).toBe("Bounded fixture 01");
  },
  90000,
);

test(
  "mod+shift+t opens the narrow Details overlay and focuses New tag name",
  async () => {
    const { seed, main } = await seedMain("tag-shortcut");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.setViewport(1000, 900);
    await app.press("id:nav-today-button");
    await app.waitFor("id:today-scroll");

    await app.keyboard.press("mod+shift+t");
    await app.waitFor("id:tag-name-input");
    expect(app.layout("id:today-scroll")).toBeNull();
    expect(app.layout("id:details-overlay")).not.toBeNull();
    expect(app.layout("id:details-pane")).toBeNull();
    await typeWithKeyboard(app, "focustag");
    expect(app.value("id:tag-name-input")).toBe("focustag");
    await app.keyboard.press("enter");
    await waitForText(app, "focustag");
    const service = await freshService(seed);
    const assignments = await service.listTagAssignments({
      resourceId: main.itemId,
    });
    expect(assignments.length).toBe(1);
    const tags = await service.listTags();
    expect(tags.map((tag) => tag.name)).toContain("focustag");
  },
  60000,
);

test(
  "mod+shift+t with no selection opens nothing and focuses nothing",
  async () => {
    const seed = await makeSeed("tag-no-selection");
    const app = await openApp(seed.root);
    await app.waitFor("id:capture-button");
    await waitForText(app, "No items yet. Capture a URL to begin.");
    await app.press("id:nav-today-button");
    await app.waitFor("id:today-scroll");

    await app.keyboard.press("mod+shift+t");
    await typeWithKeyboard(app, "abc");
    expect(app.layout("id:tag-name-input")).toBeNull();
    expect(app.layout("id:library-search-input")).toBeNull();
    expect(app.layout("id:today-scroll")).not.toBeNull();
  },
  60000,
);

test(
  "Refresh appends a failed attempt while keeping the readable version",
  async () => {
    const { seed, main } = await seedMain("refresh");
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      network: { [MAIN_URL]: { status: 404 } },
    });
    await waitForText(app, PARA0);
    await app.press("id:detail-refresh-button");
    await waitForPrefix(app, "Refresh failed:");
    expect(app.layout("id:reader-failure")).not.toBeNull();
    expect(hasText(app, "Refresh failed (not_found)")).toBe(true);
    const snapshot = await freshSnapshot(seed, main.itemId);
    expect(snapshot.readable).toBe(true);
    expect(snapshot.ordinal).toBe(1);
    expect(snapshot.latestOrdinal).toBe(2);
    expect(snapshot.latestVersionState).toBe("failed");
    expect(hasText(app, PARA0)).toBe(true);
  },
  60000,
);

test("saved views save, apply, pin, filter and delete against the real service", async () => {
  const seed = await makeSeed("saved-views-ui");
  const main = await captureAt(seed, MAIN_URL, Date.now());
  const app = await openApp(seed.root);
  await waitForText(app, PARA0);
  await app.press("id:nav-library-button");
  await app.press(`id:open-item-${main.itemId}`);
  await waitForPrefix(app, "Opened:");
  await app.press("id:nav-library-button");
  const name = "Headless unread view";
  await app.press("label:Reading state");
  await app.press("text:Unread");
  await waitForText(app, "No items yet. Capture a URL to begin.");
  await app.type("label:Saved view name", name);
  await app.press("id:save-current-view-button");
  await app.waitFor(`label:Apply saved view ${name}`);
  await app.press(`label:Pin ${name}`);
  await app.waitFor(`label:Unpin ${name}`);
  await app.press("id:clear-library-filters");
  await app.waitUntil(() => !hasText(app, "No items yet. Capture a URL to begin."), { timeout: 10000 });
  await app.press(`label:Apply saved view ${name}`);
  await waitForText(app, "No items yet. Capture a URL to begin.");
  const saved = (await freshService(seed)).listSavedViews();
  expect((await saved).length).toBe(1);
  expect((await saved)[0]?.readingState).toBe("unread");
  expect((await saved)[0]?.pinnedAtMs).not.toBeNull();
  await app.press(`label:Delete saved view ${name}`);
  await app.waitUntil(() => !hasText(app, name), { timeout: 10000 });
  expect((await (await freshService(seed)).listSavedViews()).length).toBe(0);
}, 60000);

test(
  "failed capture stays openable with failure state and a working Retry",
  async () => {
    const seed = await makeSeed("capture-failure");
    // The seed fetcher has no page for the fixture URL, so this
    // capture fails in-process and stores a failed item. The app
    // process fetches for real, and the harness fixture server
    // answers the same URL, so its Retry succeeds.
    const failed = await seed.service.captureUrl(FIXTURE_CAPTURE_URL);
    expect(failed.failed).toBe(true);
    expect(failed.failureCode).toBe("fetch_failed");
    const app = await openApp(seed.root);
    await app.waitUntil(() => app.layout("id:reader-failure") !== null, {
      timeout: 10000,
    });
    expect(app.texts().some((t) => t.includes("Failed to capture"))).toBe(
      true,
    );
    expect(hasText(app, "Capture failed (fetch_failed)")).toBe(true);
    expect(hasPrefix(app, "This page could not be fetched.")).toBe(true);
    expect(app.layout("id:detail-failure")).not.toBeNull();
    expect(app.layout("id:detail-retry-button")).not.toBeNull();

    await app.press("id:retry-capture-button");
    await waitForPrefix(app, `Captured: ${FIXTURE_CAPTURE_TITLE}`);
    await app.waitUntil(() => app.layout("id:reader-failure") === null, {
      timeout: 10000,
    });
    const snapshot = await freshSnapshot(seed, failed.item.id);
    expect(snapshot.readable).toBe(true);
    expect(snapshot.ordinal).toBe(2);
    expect(snapshot.latestVersionState).toBe("succeeded");
    expect(snapshot.failureCode).toBeUndefined();
  },
  60000,
);

test(
  "Add PDF picks a PDF file and captures it through the native picker",
  async () => {
    const { seed } = await seedMain("capture-pdf");
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    const seen: string[] = [];
    app.onPick((pick) => {
      seen.push(pick.kind);
      return [
        {
          name: "journey.pdf",
          type: "application/pdf",
          data: makeSyntheticPdf(),
        },
      ];
    });
    await app.press("id:capture-pdf-button");
    await waitForPrefix(app, "Captured: journey.pdf");
    await waitForPrefix(app, "Mode probe PDF page one marker");
    expect(seen).toEqual(["files"]);
    const picks = app.picks();
    expect(picks.length).toBe(1);
    expect(picks[0].filters).toEqual([
      { name: "PDF files", extensions: ["pdf"] },
    ]);
    const listed = await (await freshService(seed)).listItems();
    const pdf = listed.find((item) => item.title === "journey.pdf");
    expect(pdf).toBeTruthy();
    const snapshot = await freshSnapshot(seed, pdf!.id);
    expect(snapshot.blocks.length).toBe(2);
    expect(snapshot.blocks[0].page).toBe(1);
    expect(snapshot.blocks[1].page).toBe(2);
  },
  60000,
);

test(
  "Library loads older pages and resets paging when a filter changes",
  async () => {
    const { seed } = await seedMain("library-paging", { boundedExtras: 34 });
    const app = await openApp(seed.root);
    await waitForText(app, PARA0);
    await app.press("id:nav-library-button");

    expect(hasText(app, "Bounded fixture 05")).toBe(false);
    expect(hasText(app, "Bounded fixture 01")).toBe(false);
    await app.waitFor("label:Load more items");
    expect(app.layout("id:library-load-more")).toBeTruthy();

    await app.press("id:library-load-more");
    await waitForText(app, "Bounded fixture 01");
    expect(hasText(app, "Bounded fixture 05")).toBe(true);
    await app.waitUntil(() => app.layout("id:library-load-more") === null, {
      timeout: 10000,
    });

    await app.press("label:Content type");
    await app.press("text:Blog");
    await app.waitUntil(() => !hasText(app, "Bounded fixture 01"), {
      timeout: 10000,
    });
    expect(app.layout("id:library-load-more")).toBeTruthy();

    await app.press("id:library-load-more");
    await waitForText(app, "Bounded fixture 01");
  },
  90000,
);
