import { expect, open, test, type AccessibilityNode } from "nsh/test";
import type {
  AgentCitationInput,
  CitationAnchor,
  InsightsSnapshot,
  ItemSummary,
  LinkNoteInput,
  Note,
  NotesSnapshot,
  ReaderSnapshot,
  ReadingCommandInput,
  SaveNoteInput,
  SelectionInput,
  TextBlock,
  TimelineSnapshot,
  TodayEntry,
  TodaySnapshot,
} from "./src/api/types";

const PARA0 = "ALPHA marker 🙂 beta 中文 gamma delta citation target OMEGA.";
const PARA1 = "Second paragraph stays plain for pointer and keyboard selection.";
const CAPTURED_TEXT = "Captured article body text for the reader.";
const CITATION: CitationAnchor = {
  versionId: "ver-1",
  blockId: "block-0",
  startRune: 35,
  endRune: 50,
  quote: "citation target",
  page: null,
};

const runes = (text: string): string[] => Array.from(text);

const block0: TextBlock = {
  id: "block-0",
  versionId: "ver-1",
  ordinal: 0,
  kind: "paragraph",
  text: PARA0,
  startRune: 0,
  endRune: runes(PARA0).length,
  page: null,
  anchor: "block-0",
};
const block1: TextBlock = {
  id: "block-1",
  versionId: "ver-1",
  ordinal: 1,
  kind: "paragraph",
  text: PARA1,
  startRune: runes(PARA0).length + 2,
  endRune: runes(PARA0).length + 2 + runes(PARA1).length,
  page: null,
  anchor: "block-1",
};

const item1: ItemSummary = {
  id: "item-1",
  title: "Selection probe article",
  canonicalUrl: "https://example.com/selection-probe",
  contentType: "html",
  currentVersionId: "ver-1",
  updatedAtMs: 1700000000000,
};
const item2: ItemSummary = {
  id: "item-2",
  title: "Captured article",
  canonicalUrl: "https://example.com/captured",
  contentType: "html",
  currentVersionId: "ver-2",
  updatedAtMs: 1700000001000,
};
const item3: ItemSummary = {
  id: "item-3",
  title: "Recommended article",
  canonicalUrl: "https://example.com/recommended",
  contentType: "html",
  currentVersionId: "ver-3",
  updatedAtMs: 1700000002000,
};
const recommendedBlock: TextBlock = {
  id: "block-10",
  versionId: "ver-3",
  ordinal: 0,
  kind: "paragraph",
  text: "Recommended article body text.",
  startRune: 0,
  endRune: Array.from("Recommended article body text.").length,
  page: null,
  anchor: "block-10",
};
const capturedBlock: TextBlock = {
  id: "block-9",
  versionId: "ver-2",
  ordinal: 0,
  kind: "paragraph",
  text: CAPTURED_TEXT,
  startRune: 0,
  endRune: runes(CAPTURED_TEXT).length,
  page: null,
  anchor: "block-9",
};

function makeFakeCore() {
  const passages: CitationAnchor[] = [];
  const agentCitations: CitationAnchor[] = [CITATION];
  const items: ItemSummary[] = [item1];
  const calls = {
    openArgs: [] as string[],
    capturedUrls: [] as string[],
    saved: [] as SelectionInput[],
    agentSaved: [] as AgentCitationInput[],
    readingCommands: [] as ReadingCommandInput[],
    todayMoves: [] as { itemId: string; delta: number }[],
  };
  const allItems: ItemSummary[] = [item1, item2, item3];
  const itemState = new Map<string, ItemSummary>([
    [
      item1.id,
      {
        ...item1,
        readingState: "reading",
        progressBps: 2500,
        acquiredAtMs: 1699900000000,
      },
    ],
  ]);
  const withState = (item: ItemSummary): ItemSummary =>
    itemState.get(item.id) ?? { ...item, readingState: "unread", progressBps: 0 };
  const completionHistory: TimelineSnapshot["history"] = [
    { item: withState(item2), completion: "read", atMs: 1700100000000 },
  ];
  const entryFor = (item: ItemSummary, source: string, reason: string): TodayEntry => ({
    item: withState(item),
    source,
    reason,
    recommendationId: source === "recommendation" ? "rec-3" : null,
  });
  let todayEntries: TodayEntry[] = [
    entryFor(item1, "manual", "Planned for today"),
    entryFor(item2, "continue", "Continue reading"),
  ];
  let todayHidden: TodayEntry[] = [];
  let noteRows: Note[] = [];
  let noteLinks: NotesSnapshot["links"] = [];
  let noteSerial = 0;
  const notesNow = (): NotesSnapshot => ({
    notes: noteRows,
    links: noteLinks,
    hasMoreNotes: false,
    hasMoreLinks: false,
  });
  const todayNow = (): TodaySnapshot => ({
    entries: todayEntries.map((entry) => entryFor(entry.item, entry.source, entry.reason)),
    hidden: todayHidden.map((entry) => entryFor(entry.item, entry.source, entry.reason)),
    recommendations: [entryFor(item3, "recommendation", "From your shortlist")],
    totalMinutes: todayEntries.length * 15,
    staleDays: 4,
  });
  const normalized = [...runes(PARA0), ...runes("\n\n"), ...runes(PARA1)];
  const anchorFor = (input: SelectionInput): CitationAnchor => ({
    versionId: input.versionId,
    blockId: input.blockId,
    startRune: input.startRune,
    endRune: input.endRune,
    quote: runes(normalized.join("")).slice(input.startRune, input.endRune).join(""),
    page: null,
  });
  const snapshotFor = (itemId: string): ReaderSnapshot => {
    if (itemId === item3.id) {
      return {
        item: withState(item3),
        versionId: "ver-3",
        ordinal: 1,
        normalizedHash: "fake-hash-3",
        blocks: [recommendedBlock],
        passages: [],
        agentCitations: [],
        hasMoreBlocks: false,
      };
    }
    if (itemId === item2.id) {
      return {
        item: withState(item2),
        versionId: "ver-2",
        ordinal: 1,
        normalizedHash: "fake-hash-2",
        blocks: [capturedBlock],
        passages: [],
        agentCitations: [],
        hasMoreBlocks: false,
      };
    }
    return {
      item: withState(item1),
      versionId: "ver-1",
      ordinal: 1,
      normalizedHash: "fake-hash-1",
      blocks: [block0, block1],
      passages: [...passages],
      agentCitations: [...agentCitations],
      hasMoreBlocks: false,
    };
  };
  const modules = {
    "reader-core": {
      "ReaderCore.open": async (dataDir: string) => {
        calls.openArgs.push(dataDir);
        return {
          dataDir,
          schemaVersion: 5,
          integrity: "ok",
          foreignKeysClean: true,
        };
      },
      "ReaderCore.captureUrl": async (rawUrl: string) => {
        calls.capturedUrls.push(rawUrl);
        if (!items.some((item) => item.id === item2.id)) items.unshift(item2);
        return {
          item: item2,
          versionId: "ver-2",
          ordinal: 1,
          duplicate: false,
          normalizedHash: "fake-hash-2",
          normalizedChars: runes(CAPTURED_TEXT).length,
          invalidations: ["items", "reader"],
        };
      },
      "ReaderCore.capturePdf": async () => {
        throw new Error("capturePdf is not used by these journeys");
      },
      "ReaderCore.listItems": async () => items.map(withState),
      "ReaderCore.readerSnapshot": async (itemId: string) => snapshotFor(itemId),
      "ReaderCore.saveSelection": async (input: SelectionInput) => {
        calls.saved.push({ ...input });
        const anchor = anchorFor(input);
        passages.push(anchor);
        return {
          resourceId: `passage-${passages.length}`,
          anchor,
          revision: passages.length,
          invalidations: ["reader"],
        };
      },
      "ReaderCore.saveAgentCitation": async (input: AgentCitationInput) => {
        calls.agentSaved.push({ ...input });
        const anchor = anchorFor(input);
        agentCitations.push(anchor);
        return {
          resourceId: `citation-${agentCitations.length}`,
          anchor,
          revision: agentCitations.length,
          invalidations: ["reader"],
        };
      },
      "ReaderCore.retryVersion": async () => {
        throw new Error("retryVersion is not used by these journeys");
      },
      "ReaderCore.readingCommand": async (input: ReadingCommandInput) => {
        calls.readingCommands.push({ ...input });
        const base = allItems.find((item) => item.id === input.itemId);
        if (!base) throw new Error(`unknown item ${input.itemId}`);
        const current = withState(base);
        const next: ItemSummary = { ...current, updatedAtMs: 1700000010000 };
        switch (input.action) {
          case "open":
            next.readingState =
              current.readingState === "finished" ? "finished" : "reading";
            next.lastOpenedAtMs = 1700000010000;
            break;
          case "progress":
            if ((input.progressBps ?? -1) < 0 || (input.progressBps ?? 10001) > 10000) {
              throw new Error("progress outside 0..10000");
            }
            next.progressBps = input.progressBps;
            break;
          case "finish":
            if (current.readingState === "finished") throw new Error("already finished");
            next.readingState = "finished";
            next.completionKind = input.completionKind ?? "read";
            next.progressBps = 10000;
            next.completedAtMs = 1700000010000;
            break;
          case "reopen":
            if (current.readingState !== "finished") throw new Error("not finished");
            next.readingState = "reading";
            next.completionKind = undefined;
            next.completedAtMs = null;
            break;
          case "archive":
            next.archivedAtMs = input.archived ? 1700000010000 : null;
            break;
          case "shortlist":
            next.shortlistedAtMs = input.shortlisted ? 1700000010000 : null;
            break;
          case "plan":
            next.plannedForMs = input.plannedForMs ?? null;
            break;
          case "triage":
            break;
        }
        itemState.set(input.itemId, next);
        if (input.action === "finish") {
          completionHistory.push({
            item: next,
            completion: input.completionKind ?? "read",
            atMs: 1700000010000 + completionHistory.length,
          });
        }
        return snapshotFor(input.itemId);
      },
      "ReaderCore.saveNote": async (input: SaveNoteInput): Promise<Note> => {
        if (input.noteId) {
          const index = noteRows.findIndex((note) => note.id === input.noteId);
          const current = noteRows[index];
          if (!current || input.expectedRevision !== current.revision) {
            throw new Error(
              `conflict: note revision ${input.expectedRevision} != ${current?.revision}`,
            );
          }
          const next = {
            ...current,
            title: input.title,
            markdown: input.markdown,
            revision: current.revision + 1,
            updatedAtMs: current.updatedAtMs + 1,
          };
          noteRows[index] = next;
          return next;
        }
        const now = 1700000002000 + noteSerial;
        noteSerial += 1;
        const note: Note = {
          id: `note-${noteSerial}`,
          resourceId: `resource-note-${noteSerial}`,
          contentId: input.contentId,
          title: input.title,
          markdown: input.markdown,
          revision: 1,
          createdAtMs: now,
          updatedAtMs: now,
        };
        noteRows = [note, ...noteRows];
        return note;
      },
      "ReaderCore.notesSnapshot": async (contentId: string): Promise<NotesSnapshot> => ({
        ...notesNow(),
        notes: noteRows.filter((note) => note.contentId === contentId),
        links: noteLinks.filter((link) =>
          noteRows.some(
            (note) => note.id === link.noteId && note.contentId === contentId,
          ),
        ),
      }),
      "ReaderCore.linkNoteToPassage": async (
        input: LinkNoteInput,
      ): Promise<NotesSnapshot> => {
        const note = noteRows.find((candidate) => candidate.id === input.noteId);
        if (!note) throw new Error("not_found: note");
        const block = input.blockId === block0.id ? block0 : block1;
        const quote = runes(block.text)
          .slice(
            input.startRune - block.startRune,
            input.endRune - block.startRune,
          )
          .join("");
        if (
          !noteLinks.some(
            (link) =>
              link.noteId === input.noteId &&
              link.blockId === input.blockId &&
              link.startRune === input.startRune &&
              link.endRune === input.endRune,
          )
        ) {
          noteLinks.push({
            noteId: input.noteId,
            resourceId: `resource-link-${noteLinks.length + 1}`,
            kind: "passage",
            contentId: input.itemId,
            versionId: input.versionId,
            blockId: input.blockId,
            quote,
            startRune: input.startRune,
            endRune: input.endRune,
            page: null,
            createdAtMs: 1700000003000,
          });
        }
        return notesNow();
      },
      "ReaderCore.todaySnapshot": async () => todayNow(),
      "ReaderCore.moveTodayItem": async (itemId: string, delta: number) => {
        calls.todayMoves.push({ itemId, delta });
        const index = todayEntries.findIndex((entry) => entry.item.id === itemId);
        const target = index + delta;
        if (index >= 0 && target >= 0 && target < todayEntries.length) {
          const [moved] = todayEntries.splice(index, 1);
          todayEntries.splice(target, 0, moved);
        }
        return todayNow();
      },
      "ReaderCore.hideTodayItem": async (itemId: string) => {
        const index = todayEntries.findIndex((entry) => entry.item.id === itemId);
        if (index >= 0) todayHidden.push(todayEntries.splice(index, 1)[0]);
        return todayNow();
      },
      "ReaderCore.unhideTodayItem": async (itemId: string) => {
        const index = todayHidden.findIndex((entry) => entry.item.id === itemId);
        if (index >= 0) todayEntries.push(todayHidden.splice(index, 1)[0]);
        return todayNow();
      },
      "ReaderCore.timelineSnapshot": async (
        mode: "acquisition" | "completion",
        weeks?: number,
        cursor?: string,
      ): Promise<TimelineSnapshot> => {
        const weekMs = 7 * 24 * 60 * 60 * 1000;
        const dayMs = 24 * 60 * 60 * 1000;
        const startMs = 1700000000000;
        if (mode === "acquisition") {
          const count = weeks ?? 12;
          return {
            mode,
            fromMs: startMs,
            toMs: startMs + count * weekMs,
            weeks: [
              {
                startMs,
                saved: 2,
                remaining: 1,
                days: [
                  {
                    dayMs: startMs,
                    saved: 2,
                    remaining: 1,
                    entries: [withState(item1), withState(item2)],
                  },
                  { dayMs: startMs + dayMs, saved: 0, remaining: 1, entries: [] },
                ],
              },
              { startMs: startMs + weekMs, saved: 0, remaining: 0, days: [] },
            ],
            history: [],
            nextCursor: null,
          };
        }
        if (cursor === "page-2") {
          return {
            mode,
            fromMs: startMs,
            toMs: startMs + weekMs,
            weeks: [],
            history: [{ item: withState(item1), completion: "skimmed", atMs: 1700200000000 }],
            nextCursor: null,
          };
        }
        return {
          mode,
          fromMs: startMs,
          toMs: startMs + weekMs,
          weeks: [],
          history: [...completionHistory],
          nextCursor: "page-2",
        };
      },
      "ReaderCore.insightsSnapshot": async (): Promise<InsightsSnapshot> => {
        const weekMs = 7 * 24 * 60 * 60 * 1000;
        const startMs = 1700000000000;
        const weeks = Array.from({ length: 12 }, (_, index) => ({
          startMs: startMs + index * weekMs,
          saved: index === 0 ? 1 : index === 11 ? 2 : 0,
          read: index === 11 ? 1 : 0,
          skimmed: index === 11 ? 1 : 0,
        }));
        return { nowMs: startMs + 12 * weekMs, weeks, ages: [1, 2, 3, 4, 5] };
      },
    },
  };
  return { modules, calls };
}

type OpenedApp = Awaited<ReturnType<typeof open>>;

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
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    expect(fake.calls.openArgs.length).toBe(1);
    expect(fake.calls.openArgs[0].length).toBeGreaterThan(0);
    expect(app.layout("id:left-pane")?.width).toBe(216);
    expect(app.layout("id:details-pane")?.width).toBe(344);
    expect((app.layout("id:main-pane")?.width ?? 0) > 500).toBe(true);
    expect(hasText(app, "Selection probe article")).toBe(true);
    expect(app.texts().some((t) => t.includes("Version 1"))).toBe(true);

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
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    const width = app.layout("id:reader-text-0")?.width ?? 0;
    expect(width).toBeGreaterThan(0);
    await app.drag("id:reader-text-0", { x: Math.round(width * 0.25) });
    await app.waitUntil(() => app.layout("id:selection-toolbar") !== null, {
      timeout: 10000,
    });
    await app.press("id:save-selection-button");
    await waitForPrefix(app, "Selection saved");
    expect(fake.calls.saved.length).toBeGreaterThan(0);
    for (const input of fake.calls.saved) {
      expect(Object.keys(input).sort()).toEqual(
        ["blockId", "endRune", "itemId", "startRune", "versionId"].sort(),
      );
      expect(input.itemId).toBe("item-1");
      expect(input.versionId).toBe("ver-1");
      expect(input.startRune).toBeLessThan(input.endRune);
      if (input.blockId === "block-0") {
        expect(input.startRune).toBeGreaterThanOrEqual(0);
        expect(input.endRune).toBeLessThanOrEqual(runes(PARA0).length);
      } else {
        expect(input.blockId).toBe("block-1");
        expect(input.startRune).toBeGreaterThanOrEqual(block1.startRune);
        expect(input.endRune).toBeLessThanOrEqual(block1.endRune);
      }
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
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    await app.drag("id:reader-text-0", { x: 30 });
    await app.keyboard.press("mod+a");
    await app.waitUntil(() => app.layout("id:selection-toolbar") !== null, {
      timeout: 10000,
    });
    await app.press("id:save-selection-button");
    await waitForPrefix(app, "Selection saved in 2 paragraphs");
    expect(fake.calls.saved).toEqual([
      {
        itemId: "item-1",
        versionId: "ver-1",
        blockId: "block-0",
        startRune: 0,
        endRune: runes(PARA0).length,
      },
      {
        itemId: "item-1",
        versionId: "ver-1",
        blockId: "block-1",
        startRune: block1.startRune,
        endRune: block1.endRune,
      },
    ]);
  },
  60000,
);

test(
  "capture dialog closes on Escape, focus returns to Capture, submit captures",
  async () => {
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    await app.press("id:capture-button");
    await waitForText(app, "Capture a URL");
    await app.type("label:URL", "https://example.com/captured");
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
    await app.type("label:URL", "https://example.com/captured");
    await app.press("id:capture-submit-button");
    await waitForPrefix(app, "Captured: Captured article");
    expect(fake.calls.capturedUrls).toEqual(["https://example.com/captured"]);
    await waitForText(app, CAPTURED_TEXT);
  },
  60000,
);

test(
  "narrow layout uses the 344pt details overlay and resizes both ways",
  async () => {
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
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
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    const width = app.layout("id:reader-text-0")?.width ?? 0;
    await app.drag("id:reader-text-0", { x: Math.max(30, Math.round(width * 0.15)) });
    await app.waitUntil(() => app.layout("id:selection-toolbar") !== null, {
      timeout: 10000,
    });
    await app.press("id:save-agent-citation-button");
    await waitForPrefix(app, "Agent citation saved:");
    expect(fake.calls.agentSaved.length).toBe(1);
    const input = fake.calls.agentSaved[0];
    expect(Object.keys(input).sort()).toEqual(
      ["blockId", "claimText", "endRune", "itemId", "startRune", "versionId"].sort(),
    );
    expect(input.claimText).toBe(
      `User-saved citation (paragraph 1, runes ${input.startRune}-${input.endRune})`,
    );

    await app.press("id:agent-citation-1");
    await waitForPrefix(app, "Showing citation:");
    app.dispose();

    const reopened = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(reopened, PARA0);
    await reopened.waitUntil(() => reopened.shows("id:agent-citation-1"), {
      timeout: 10000,
    });
    await reopened.press("id:agent-citation-1");
    await waitForPrefix(reopened, "Showing citation:");
  },
  60000,
);

test(
  "accessibility roles name the controls, header, and dialog",
  async () => {
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    const nodes: AccessibilityNode[] = [];
    flatten(app.accessibility(), nodes);
    expect(
      nodes.some((n) => n.role === "button" && n.name === "Capture"),
    ).toBe(true);
    expect(
      nodes.some(
        (n) => n.role === "header" && n.name === "Selection probe article",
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
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    expect(fake.calls.readingCommands).toEqual([]);
    await app.press("id:item-item-1");
    await waitForPrefix(app, "Opened: Selection probe article");
    expect(fake.calls.readingCommands).toEqual([
      { itemId: "item-1", action: "open" },
    ]);
  },
  60000,
);

test(
  "reading controls send finish, reopen, archive, shortlist, plan and triage",
  async () => {
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    await app.waitUntil(() => app.layout("id:reading-controls") !== null, {
      timeout: 10000,
    });
    expect(hasText(app, "reading · 25% read")).toBe(true);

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
    await app.press("id:reading-plan-button");
    await waitForPrefix(app, "Plan cleared");

    await app.press("id:reading-triage-button");
    await waitForPrefix(app, "Triaged");

    const byAction = (action: string) =>
      fake.calls.readingCommands.filter((c) => c.action === action);
    expect(byAction("finish")).toEqual([
      { itemId: "item-1", action: "finish", completionKind: "read" },
      { itemId: "item-1", action: "finish", completionKind: "skimmed" },
    ]);
    expect(byAction("reopen").length).toBe(2);
    expect(byAction("archive")).toEqual([
      { itemId: "item-1", action: "archive", archived: true },
      { itemId: "item-1", action: "archive", archived: false },
    ]);
    expect(byAction("shortlist")).toEqual([
      { itemId: "item-1", action: "shortlist", shortlisted: true },
    ]);
    expect(byAction("plan")).toEqual([
      { itemId: "item-1", action: "plan", plannedForMs: startOfToday.getTime() },
      { itemId: "item-1", action: "plan", plannedForMs: null },
    ]);
    expect(byAction("triage")).toEqual([{ itemId: "item-1", action: "triage" }]);
  },
  60000,
);

test(
  "Notes create, link a passage, edit with revisions and reject stale writes",
  async () => {
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    await app.keyboard.press("mod+a");
    await app.press("id:save-selection-button");
    await waitForPrefix(app, "Selection saved");
    await app.press("id:saved-selection-0");
    await waitForPrefix(app, "Showing citation:");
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

    await app.press("id:note-edit-0");
    await fake.modules["reader-core"]["ReaderCore.saveNote"]({
      noteId: "note-1",
      contentId: "item-1",
      title: "External revision",
      markdown: "Written elsewhere",
      expectedRevision: 2,
    });
    await app.keyboard.press("mod+a");
    await app.type("label:Note title", "Stale revision");
    await app.press("id:note-save-button");
    await waitForPrefix(app, "conflict: note revision 2 != 3");
    expect(app.layout("id:note-editor")).not.toBeNull();
    const stored = await fake.modules["reader-core"]["ReaderCore.notesSnapshot"](
      "item-1",
    );
    expect(stored.notes[0].title).toBe("External revision");
    expect(stored.notes[0].revision).toBe(3);
  },
  60000,
);

test(
  "Today moves, hides and unhides entries and opens recommendations in the reader",
  async () => {
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    await app.press("id:nav-today-button");
    await app.waitUntil(() => app.layout("id:today-open-item-1") !== null, {
      timeout: 10000,
    });
    expect(hasText(app, "30 minutes · 2 items")).toBe(true);
    expect(app.layout("id:today-recommendation-item-3")).toBeTruthy();

    await app.press("id:today-move-down-item-1");
    await app.waitUntil(() => fake.calls.todayMoves.length === 1, {
      timeout: 10000,
    });
    expect(fake.calls.todayMoves).toEqual([{ itemId: "item-1", delta: 1 }]);
    const nodes: AccessibilityNode[] = [];
    flatten(app.accessibility(), nodes);
    expect(
      nodes.some(
        (n) =>
          n.role === "button" &&
          n.name === "Move Selection probe article down" &&
          n.disabled,
      ),
    ).toBe(true);

    await app.press("id:today-hide-item-2");
    await app.waitUntil(() => app.layout("id:today-unhide-item-2") !== null, {
      timeout: 10000,
    });
    await app.press("id:today-unhide-item-2");
    await app.waitUntil(() => app.layout("id:today-open-item-2") !== null, {
      timeout: 10000,
    });

    await app.press("id:today-recommendation-item-3");
    await waitForText(app, "Recommended article body text.");
    expect(fake.calls.readingCommands).toEqual([
      { itemId: "item-3", action: "open" },
    ]);
  },
  60000,
);

test(
  "Timeline acquisition groups by week and day; completion pages and opens history",
  async () => {
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    await app.press("id:nav-timeline-button");
    await app.waitUntil(() => app.layout("id:timeline-item-item-1") !== null, {
      timeout: 10000,
    });
    expect(app.texts().some((t) => t.startsWith("Week of "))).toBe(true);

    await app.press("id:timeline-completion-button");
    await app.waitUntil(
      () => app.layout("id:timeline-history-0") !== null,
      { timeout: 10000 },
    );
    await app.press("id:timeline-load-more-button");
    await app.waitUntil(
      () => app.layout("id:timeline-history-1") !== null,
      { timeout: 10000 },
    );

    await app.press("id:timeline-history-1");
    await waitForText(app, PARA0);
    expect(fake.calls.readingCommands).toEqual([
      { itemId: "item-1", action: "open" },
    ]);
  },
  60000,
);

test(
  "Insights data tables match the snapshot",
  async () => {
    const fake = makeFakeCore();
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      modules: fake.modules,
    });
    await waitForText(app, PARA0);
    await app.press("id:nav-insights-button");
    await app.waitUntil(() => app.layout("id:insights-chart") !== null, {
      timeout: 10000,
    });
    expect(hasText(app, "You saved 3 and finished 2 over 12 weeks.")).toBe(true);
    expect(hasText(app, "Over 90 days")).toBe(true);
    expect(app.layout("id:insights-weeks-table")).toBeTruthy();
    expect(app.layout("id:insights-ages-table")).toBeTruthy();
    expect(hasText(app, "Nov 15")).toBe(true);
    expect(hasText(app, "Jan 31")).toBe(true);
  },
  60000,
);
