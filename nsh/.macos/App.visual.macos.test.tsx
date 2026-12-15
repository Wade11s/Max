import { writeFile } from "fs/promises";
import { expect, open, test, type AccessibilityNode } from "nsh/test";
import { LONG_TITLE, seedMacStore } from "./seed-store";

type OpenedApp = Awaited<ReturnType<typeof open>>;

const EVIDENCE_DIR = "../docs/pstack/nsh-migration/evidence/ui";
const FOOTER =
  "Stored on this Mac. No account, no sync. Today works without an Agent.";

const openApp = async (
  options: {
    colorScheme?: "light" | "dark";
    reducedMotion?: boolean;
    width?: number;
    height?: number;
  } = {},
): Promise<OpenedApp> => {
  return open("../App.tsx", {
    width: options.width ?? 1440,
    height: options.height ?? 900,
    platform: "macos",
    network: "live",
    colorScheme: options.colorScheme ?? "light",
    reducedMotion: options.reducedMotion ?? false,
  });
};

const hasText = (app: OpenedApp, text: string): boolean =>
  app.texts().some((t) => t === text);
const hasPrefix = (app: OpenedApp, prefix: string): boolean =>
  app.texts().some((t) => t.startsWith(prefix));
const waitForText = async (app: OpenedApp, text: string): Promise<void> => {
  await app.waitUntil(() => hasText(app, text), { timeout: 15000 });
};
const waitForPrefix = async (app: OpenedApp, prefix: string): Promise<void> => {
  await app.waitUntil(() => hasPrefix(app, prefix), { timeout: 15000 });
};

function flatten(node: AccessibilityNode | null, out: AccessibilityNode[]): void {
  if (!node) return;
  out.push(node);
  for (const child of node.children) flatten(child, out);
}

function allNodes(app: OpenedApp): AccessibilityNode[] {
  const nodes: AccessibilityNode[] = [];
  flatten(app.accessibility(), nodes);
  return nodes;
}

function buttonByName(
  app: OpenedApp,
  name: string,
): AccessibilityNode | undefined {
  return allNodes(app).find((n) => n.role === "button" && n.name === name);
}

function trimNode(node: AccessibilityNode): Record<string, unknown> {
  return {
    role: node.role ?? null,
    name: node.name,
    label: node.label ?? null,
    disabled: node.disabled,
    selected: node.selected,
    expanded: node.expanded ?? null,
    checked: node.checked ?? null,
    pressed: node.pressed ?? null,
    busy: node.busy,
    level: node.level ?? null,
    description: node.description ?? null,
    value: node.value ?? null,
    children: node.children.map(trimNode),
  };
}

const openSeededReader = async (app: OpenedApp): Promise<void> => {
  if (app.layout("id:reader-text-1") === null || app.layout("id:agent-citation-0") === null) {
    await app.press("id:nav-library-button");
    await app.press("NSH slice one fixture");
    await app.press("id:detail-read-button");
    await waitForPrefix(app, "Opened:");
  }
  await app.waitFor("id:reader-text-1");
  await app.waitFor("id:agent-citation-0");
};

test(
  "empty library in light and dark at 1440x900 keeps the shell hierarchy",
  async () => {
    const app = await openApp({ colorScheme: "light" });
    await app.waitFor("id:capture-button");
    await waitForText(app, "No items yet. Capture a URL to begin.");
    await waitForText(app, FOOTER);
    await waitForText(app, "Select an item to see its details.");

    const lightSidebar = app.viewStyle("id:left-pane")?.backgroundColor ?? null;
    expect(lightSidebar).toBeTruthy();
    expect(buttonByName(app, "Capture")?.disabled).toBe(false);
    expect(buttonByName(app, "Library")?.selected).toBe(true);
    expect(buttonByName(app, "Today")?.selected).toBe(false);
    await app.screenshot(`${EVIDENCE_DIR}/empty-light.png`);

    await app.setColorScheme("dark");
    await app.waitUntil(
      () =>
        (app.viewStyle("id:left-pane")?.backgroundColor ?? null) !==
        lightSidebar,
      { timeout: 15000 },
    );
    await waitForText(app, FOOTER);
    await app.screenshot(`${EVIDENCE_DIR}/empty-dark.png`);
  },
  90000,
);

test(
  "keyboard only Tab and Return opens Capture, Escape closes and refocuses it",
  async () => {
    const app = await openApp({ colorScheme: "light" });
    await app.waitFor("id:capture-button");
    await app.keyboard.press("tab");
    await app.screenshot(`${EVIDENCE_DIR}/keyboard-focus.png`);
    await app.keyboard.press("enter");
    await app.waitUntil(() => hasText(app, "Capture a URL"), {
      timeout: 15000,
    });
    await app.screenshot(`${EVIDENCE_DIR}/keyboard-capture.png`);

    await app.keyboard.press("escape");
    await app.waitUntil(() => !hasText(app, "Capture a URL"), {
      timeout: 15000,
    });
    // Focus returns to the Capture trigger, so Return opens the dialog again.
    await app.keyboard.press("enter");
    await app.waitUntil(() => hasText(app, "Capture a URL"), {
      timeout: 15000,
    });
    await app.keyboard.press("escape");
    await app.waitUntil(() => !hasText(app, "Capture a URL"), {
      timeout: 15000,
    });
  },
  90000,
);

test(
  "minimum 960x600 keeps capture, navigation and Details reachable",
  async () => {
    const app = await openApp({ width: 960, height: 600 });
    await app.waitFor("id:capture-button");
    await waitForText(app, FOOTER);
    expect(buttonByName(app, "Capture")?.disabled).toBe(false);
    expect(buttonByName(app, "Library")?.disabled).toBe(false);
    expect(hasText(app, "Details")).toBe(true);
    await app.press("id:capture-button");
    await app.waitFor("Capture a URL");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !hasText(app, "Capture a URL"), { timeout: 5000 });
    await app.screenshot(`${EVIDENCE_DIR}/minimum-960x600.png`);
  },
  60000,
);

test(
  "narrow 1000x900 keeps the reader and reaches Details as an overlay",
  async () => {
    await seedMacStore();
    const app = await openApp({ width: 1440, height: 900 });
    await openSeededReader(app);
    await app.setViewport(1000, 900);
    await app.waitUntil(() => app.layout("id:details-pane") === null, {
      timeout: 15000,
    });
    await app.screenshot(`${EVIDENCE_DIR}/narrow-reader.png`);

    const collapsed = buttonByName(app, "Show details");
    expect(collapsed).toBeTruthy();
    expect(collapsed?.expanded).toBe(false);

    await app.press("id:details-button");
    await app.waitUntil(
      () => app.layout("id:details-overlay")?.width === 344,
      { timeout: 15000 },
    );
    const expanded = buttonByName(app, "Hide details");
    expect(expanded?.expanded).toBe(true);
    await app.screenshot(`${EVIDENCE_DIR}/narrow-details.png`);

    await app.press("id:close-details-button");
    await app.waitUntil(() => app.layout("id:details-overlay") === null, {
      timeout: 15000,
    });
  },
  90000,
);

test(
  "seeded mixed-language reader proves light and dark, roles, names and states",
  async () => {
    await seedMacStore();
    const app = await openApp({ colorScheme: "light" });
    await openSeededReader(app);

    const lightSidebar = app.viewStyle("id:left-pane")?.backgroundColor ?? null;
    const visibleText = [...app.texts(), ...allNodes(app).map((n) => n.name)];
    expect(visibleText.some((t) => t.includes("中文"))).toBe(true);
    expect(visibleText.some((t) => t.includes("citation target"))).toBe(true);
    await app.screenshot(`${EVIDENCE_DIR}/seeded-reader-light.png`);

    await app.setColorScheme("dark");
    await app.waitUntil(
      () =>
        (app.viewStyle("id:left-pane")?.backgroundColor ?? null) !==
        lightSidebar,
      { timeout: 15000 },
    );
    await app.screenshot(`${EVIDENCE_DIR}/seeded-reader-dark.png`);
    await app.setColorScheme("light");
    await app.waitUntil(
      () =>
        (app.viewStyle("id:left-pane")?.backgroundColor ?? null) ===
        lightSidebar,
      { timeout: 15000 },
    );

    await app.press("id:agent-citation-0");
    await waitForPrefix(app, "Showing citation:");

    await app.press("id:nav-library-button");
    const nodes = allNodes(app);
    const byName = (name: string) =>
      nodes.find((n) => n.role === "button" && n.name === name);

    expect(nodes.some((n) => n.role === "header" && n.name === "Details")).toBe(true);
    expect(
      nodes.some(
        (n) => n.role === "header" && n.name === "NSH slice one fixture",
      ),
    ).toBe(true);
    for (const name of ["Today", "Library", "Timeline", "Insights", "Agent"]) {
      expect(byName(name)).toBeTruthy();
    }
    expect(byName("Library")?.selected).toBe(true);
    expect(byName("Today")?.selected).toBe(false);
    expect(byName("Timeline")?.selected).toBe(false);
    expect(byName("Capture")?.disabled).toBe(false);
    expect(byName("NSH slice one fixture")?.selected).toBe(true);
    expect(byName("Save current filters")?.disabled).toBe(true);
    expect(
      nodes.some(
        (n) =>
          n.role === "button" &&
          n.name.startsWith("Show saved selection:"),
      ),
    ).toBe(true);
    expect(
      nodes.some(
        (n) =>
          n.role === "button" &&
          n.selected &&
          n.name.startsWith("Show Agent citation:"),
      ),
    ).toBe(true);

    const root = app.accessibility();
    expect(root).toBeTruthy();
    if (!root) return;
    const dataDir = process.env.MAX_READER_DATA_DIR;
    if (!dataDir) throw new Error("MAX_READER_DATA_DIR is required");
    await writeFile(
      `${dataDir}/visual-accessibility.json`,
      `${JSON.stringify(
        {
          viewport: { width: 1440, height: 900 },
          colorScheme: "light",
          checks: {
            header: "Details and reader title have role header",
            nav: "Today, Library, Timeline, Insights, Agent buttons; Library selected",
            capture: "Capture button enabled",
            itemRow: "NSH slice one fixture button selected",
            details: "Details header present at 1440px; overlay expanded state covered in the narrow test",
            disabled: "Save current filters disabled with an empty view name",
          },
          tree: trimNode(root),
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  },
  90000,
);

test(
  "long title wraps in the library list, reader head and Details pane",
  async () => {
    await seedMacStore({ longTitle: true });
    const app = await openApp({ colorScheme: "light" });
    await app.press("id:nav-library-button");
    await app.waitUntil(
      () => buttonByName(app, LONG_TITLE) !== undefined,
      { timeout: 15000 },
    );
    const rowHeight =
      app.layout(`label:${LONG_TITLE}`)?.height ?? 0;
    expect(rowHeight).toBeGreaterThan(80);

    await app.press(`label:${LONG_TITLE}`);
    await app.press("id:detail-read-button");
    await waitForPrefix(app, "Opened:");
    await app.waitFor("id:details-pane");
    await app.waitUntil(() => app.texts().filter((t) => t === LONG_TITLE).length >= 2, {
      timeout: 15000,
    });
    expect(app.layout("id:details-pane")?.width).toBe(344);
    await app.screenshot(`${EVIDENCE_DIR}/long-title.png`);
  },
  90000,
);

test(
  "reduced motion navigation still moves between views",
  async () => {
    await seedMacStore();
    const app = await openApp({ colorScheme: "light", reducedMotion: true });
    await openSeededReader(app);

    await app.press("id:nav-today-button");
    await app.waitFor("id:today-total");
    await app.screenshot(`${EVIDENCE_DIR}/reduced-motion-today.png`);

    await app.press("id:nav-library-button");
    await openSeededReader(app);
    expect(buttonByName(app, "Library")?.selected).toBe(true);
  },
  90000,
);

async function typeWithKeyboard(app: OpenedApp, text: string): Promise<void> {
  for (const ch of text) {
    await app.keyboard.press(ch === "-" ? "minus" : ch === " " ? "space" : ch);
  }
}

test(
  "focused Search and New tag name controls photographed in light and dark",
  async () => {
    await seedMacStore();
    const app = await openApp({ colorScheme: "light" });
    await openSeededReader(app);
    const lightSidebar = app.viewStyle("id:left-pane")?.backgroundColor ?? null;
    expect(lightSidebar).toBeTruthy();

    await app.keyboard.press("mod+f");
    await app.waitFor("id:library-search-input");
    await typeWithKeyboard(app, "fixture");
    expect(app.value("id:library-search-input")).toBe("fixture");
    await app.screenshot(`${EVIDENCE_DIR}/library-search-light.png`);

    await app.setColorScheme("dark");
    await app.waitUntil(
      () =>
        (app.viewStyle("id:left-pane")?.backgroundColor ?? null) !==
        lightSidebar,
      { timeout: 15000 },
    );
    await app.screenshot(`${EVIDENCE_DIR}/library-search-dark.png`);
    await app.setColorScheme("light");
    await app.waitUntil(
      () =>
        (app.viewStyle("id:left-pane")?.backgroundColor ?? null) ===
        lightSidebar,
      { timeout: 15000 },
    );

    await app.clear("id:library-search-input");
    await app.keyboard.press("mod+shift+t");
    await app.waitFor("id:tag-name-input");
    await typeWithKeyboard(app, "evidence");
    expect(app.value("id:tag-name-input")).toBe("evidence");
    await app.screenshot(`${EVIDENCE_DIR}/tag-name-focus-light.png`);

    await app.setColorScheme("dark");
    await app.waitUntil(
      () =>
        (app.viewStyle("id:left-pane")?.backgroundColor ?? null) !==
        lightSidebar,
      { timeout: 15000 },
    );
    await app.screenshot(`${EVIDENCE_DIR}/tag-name-focus-dark.png`);
  },
  90000,
);
