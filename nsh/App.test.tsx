import { expect, open, test, type AccessibilityNode } from "nsh/test";
import type {
  AgentCitationInput,
  CitationAnchor,
  ItemSummary,
  ReaderSnapshot,
  SelectionInput,
  TextBlock,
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
  };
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
    if (itemId === item2.id) {
      return {
        item: item2,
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
      item: item1,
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
      "ReaderCore.listItems": async () => [...items],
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
