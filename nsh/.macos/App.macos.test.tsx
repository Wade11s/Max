import { expect, open, test, type AccessibilityNode } from "nsh/test";

type OpenedApp = Awaited<ReturnType<typeof open>>;

const LOG_DIR = "../.scratch/nsh-migration/logs";

const openReal = (): Promise<OpenedApp> =>
  open("../App.tsx", { width: 1440, height: 900, platform: "macos" });

const hasPrefix = (app: OpenedApp, prefix: string): boolean =>
  app.texts().some((t) => t.startsWith(prefix));
const hasText = (app: OpenedApp, text: string): boolean =>
  app.texts().some((t) => t === text);
const waitForPrefix = async (app: OpenedApp, prefix: string): Promise<void> => {
  await app.waitUntil(() => hasPrefix(app, prefix), { timeout: 15000 });
};
const requireSeededReader = async (app: OpenedApp): Promise<void> => {
  await app.waitFor("id:reader-text-1");
  await app.waitFor("id:agent-citation-0");
};

function flatten(node: AccessibilityNode | null, out: AccessibilityNode[]): void {
  if (!node) return;
  out.push(node);
  for (const child of node.children) flatten(child, out);
}

function savedSelectionCount(app: OpenedApp): number {
  const nodes: AccessibilityNode[] = [];
  flatten(app.accessibility(), nodes);
  return nodes.filter(
    (node) =>
      node.role === "button" && node.name.startsWith("Show saved selection:"),
  ).length;
}

test(
  "pointer drag selects in the reader surface and saves the selection",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    const width = app.layout("id:reader-text-0")?.width ?? 0;
    expect(width).toBeGreaterThan(0);
    await app.drag("id:reader-text-0", { x: Math.round(width * 0.25) });
    await app.screenshot(`${LOG_DIR}/slice1-ui-macos-pointer.png`);
    await app.press("Save selection");
    await waitForPrefix(app, "Selection saved");
    await app.waitUntil(() => savedSelectionCount(app) >= 1, {
      timeout: 15000,
    });
  },
  60000,
);

test(
  "keyboard select-all crosses blocks and saves both paragraphs",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.keyboard.press("mod+a");
    await app.screenshot(`${LOG_DIR}/slice1-ui-macos-keyboard.png`);
    await app.press("Save selection");
    await waitForPrefix(app, "Selection saved in 2 paragraphs");
    await app.waitUntil(() => savedSelectionCount(app) >= 2, {
      timeout: 15000,
    });
  },
  60000,
);

test(
  "Agent citation activation paints exactly its range and reveals its block",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    const citedSelector = "id:reader-text-0 >> text:citation target";
    const inactive = app.spanStyle(citedSelector).backgroundColor ?? null;
    await app.press("id:agent-citation-0");
    await waitForPrefix(app, "Showing citation:");
    await app.wait(600);
    const active = app.spanStyle(citedSelector).backgroundColor ?? null;
    expect(active).toBeTruthy();
    expect(active).not.toBe(inactive);
    await app.screenshot(`${LOG_DIR}/slice1-ui-macos-citation-paint.png`);
    const nodes: AccessibilityNode[] = [];
    flatten(app.accessibility(), nodes);
    expect(
      nodes.some(
        (n) =>
          n.role === "button" &&
          n.selected &&
          n.name.startsWith("Show Agent citation:"),
      ),
    ).toBe(true);
  },
  60000,
);

test(
  "capture dialog: Escape closes it and focus returns to the Capture button",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.waitFor("id:capture-button");
    await app.press("id:capture-button");
    await app.waitUntil(() => hasText(app, "Capture a URL"), {
      timeout: 15000,
    });
    await app.type("label:URL", "https://example.com/not-submitted");
    await app.screenshot(`${LOG_DIR}/slice1-ui-macos-dialog.png`);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !hasText(app, "Capture a URL"), {
      timeout: 15000,
    });
    await app.keyboard.press("enter");
    await app.waitUntil(() => hasText(app, "Capture a URL"), {
      timeout: 15000,
    });
    await app.press("id:capture-cancel-button");
    await app.waitUntil(() => !hasText(app, "Capture a URL"), {
      timeout: 15000,
    });
  },
  60000,
);

test(
  "three-pane layout, overlay below 1120, and accessibility roles",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.waitFor("id:left-pane");
    await app.waitUntil(
      () =>
        app.layout("id:left-pane")?.width === 216 &&
        app.layout("id:details-pane")?.width === 344,
      { timeout: 15000 },
    );
    const nodes: AccessibilityNode[] = [];
    flatten(app.accessibility(), nodes);
    expect(
      nodes.some((n) => n.role === "button" && n.name === "Capture"),
    ).toBe(true);
    expect(nodes.some((n) => n.role === "header")).toBe(true);
    await app.screenshot(`${LOG_DIR}/slice1-ui-macos-wide.png`);

    await app.setViewport(1000, 900);
    await app.waitUntil(() => app.layout("id:details-pane") === null, {
      timeout: 15000,
    });
    await app.press("id:details-button");
    await app.waitUntil(
      () => app.layout("id:details-overlay")?.width === 344,
      { timeout: 15000 },
    );
    await app.screenshot(`${LOG_DIR}/slice1-ui-macos-narrow-overlay.png`);
  },
  60000,
);
