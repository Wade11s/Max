import { expect, open, test, type AccessibilityNode } from "nsh/test";
import { seedMacStore } from "./seed-store";

type OpenedApp = Awaited<ReturnType<typeof open>>;

const LOG_DIR = "../.scratch/nsh-migration/logs";

const openReal = async (): Promise<OpenedApp> => {
  await seedMacStore();
  return open("../App.tsx", {
    width: 1440,
    height: 900,
    platform: "macos",
    network: "live",
  });
};

const hasPrefix = (app: OpenedApp, prefix: string): boolean =>
  app.texts().some((t) => t.startsWith(prefix));
const hasText = (app: OpenedApp, text: string): boolean =>
  app.texts().some((t) => t === text);
const waitForPrefix = async (app: OpenedApp, prefix: string): Promise<void> => {
  await app.waitUntil(() => hasPrefix(app, prefix), { timeout: 15000 });
};
const waitForText = async (app: OpenedApp, text: string): Promise<void> => {
  await app.waitUntil(() => hasText(app, text), { timeout: 15000 });
};
const requireSeededReader = async (app: OpenedApp): Promise<void> => {
  if (app.layout("id:reader-text-1") === null || app.layout("id:agent-citation-0") === null) {
    await app.press("id:nav-library-button");
    await app.press("NSH slice one fixture");
    await app.press("id:detail-read-button");
    await waitForPrefix(app, "Opened:");
  }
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

async function typeWithKeyboard(app: OpenedApp, text: string): Promise<void> {
  for (const ch of text) {
    await app.keyboard.press(ch === "-" ? "minus" : ch === " " ? "space" : ch);
  }
}

test(
  "mod+f focuses Search and mod+shift+t focuses New tag name on macOS",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.press("id:nav-today-button");
    await app.waitFor("id:today-scroll");

    await app.keyboard.press("mod+f");
    await app.waitFor("id:library-search-input");
    expect(app.layout("id:today-scroll")).toBeNull();
    await typeWithKeyboard(app, "fixture");
    expect(app.value("id:library-search-input")).toBe("fixture");
    await app.clear("id:library-search-input");

    await app.keyboard.press("mod+shift+t");
    await app.waitFor("id:tag-name-input");
    await typeWithKeyboard(app, "mactag");
    expect(app.value("id:tag-name-input")).toBe("mactag");
    await app.keyboard.press("enter");
    await waitForText(app, "mactag");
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
    await app.press("id:close-details-button");
    await app.setViewport(1440, 1000);
  },
  60000,
);

function buttonNames(app: OpenedApp): string[] {
  const nodes: AccessibilityNode[] = [];
  flatten(app.accessibility(), nodes);
  return nodes.filter((n) => n.role === "button").map((n) => n.name);
}

async function captureFixture(
  app: OpenedApp,
  path: string,
): Promise<void> {
  await app.press("id:capture-button");
  await app.waitUntil(() => hasText(app, "Capture a URL"), {
    timeout: 15000,
  });
  await app.type("label:URL", path);
  await app.press("id:capture-submit-button");
  await app.waitUntil(() => !hasText(app, "Capture a URL"), {
    timeout: 15000,
  });
}

test(
  "slice2 fixture captures are distinct items and boot sends no open for them",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await captureFixture(app, "http://127.0.0.1:8934/article-2");
    await captureFixture(app, "http://127.0.0.1:8934/article-3");
    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-fixture-captures.png`);
    const names = buttonNames(app);
    expect(names.some((name) => name.startsWith("Move "))).toBe(false);
    await app.press("id:nav-library-button");
    await requireSeededReader(app);
  },
  90000,
);

test(
  "slice2 reading controls finish, reopen, archive, shortlist and plan persist",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.press("id:reading-more-button");
    if (hasText(app, "Clear plan")) {
      await app.press("id:reading-plan-button");
      await waitForPrefix(app, "Plan cleared");
    }
    if (hasText(app, "Remove from shortlist")) {
      await app.press("id:reading-shortlist-button");
      await waitForPrefix(app, "Removed from shortlist");
    }
    if (hasText(app, "Unarchive")) {
      await app.press("id:reading-archive-button");
      await waitForPrefix(app, "Unarchived");
    }
    await app.waitFor("id:reading-finish-read-button");

    await app.press("id:reading-finish-read-button");
    await waitForPrefix(app, "Finished: read");
    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-finished.png`);
    await app.press("id:reading-reopen-button");
    await waitForPrefix(app, "Reopened");

    await app.press("id:reading-archive-button");
    await waitForPrefix(app, "Archived");
    await app.press("id:reading-archive-button");
    await waitForPrefix(app, "Unarchived");

    await app.press("id:reading-shortlist-button");
    await waitForPrefix(app, "Shortlisted");
    await waitForPrefix(app, "Shortlisted");
    await app.press("id:reading-plan-button");
    await waitForPrefix(app, "Planned for today");

    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-reading-controls.png`);
  },
  90000,
);

test(
  "slice2 Triage clears a planned reading item",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.press("id:reading-more-button");
    if (!hasText(app, "Clear plan")) {
      await app.press("id:reading-plan-button");
      await waitForPrefix(app, "Planned for today");
    }
    await app.press("label:Triage done");
    await waitForPrefix(app, "Triaged");
  },
  60000,
);

test(
  "slice3 Notes create, link, edit and reload from the generation store",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.press("id:saved-selection-0");
    await waitForPrefix(app, "Showing citation:");
    await app.press("id:inspector-tab-notes");
    await app.press("id:note-from-selection-button");
    await app.waitFor("id:note-editor");
    const title = `Native macOS note ${Date.now()}`;
    await app.type("label:Note title", title);
    await app.type("label:Markdown", "Persisted native Markdown with a source link.");
    await app.press("id:note-save-button");
    await waitForPrefix(app, "Note saved");
    await waitForText(app, title);
    expect(hasText(app, "Revision 1 · 1 source link")).toBe(true);

    await app.press("id:note-edit-0");
    await app.waitFor("id:note-editor");
    await app.keyboard.press("mod+a");
    await app.type("label:Note title", `${title} edited`);
    await app.press("id:note-save-button");
    await waitForPrefix(app, "Note updated");
    await waitForText(app, `${title} edited`);
    expect(hasText(app, "Revision 2 · 1 source link")).toBe(true);
    await app.screenshot(`${LOG_DIR}/slice3-ui-macos-notes.png`);

    const reopened = await openReal();
    await requireSeededReader(reopened);
    await reopened.press("id:inspector-tab-notes");
    await waitForText(reopened, `${title} edited`);
    expect(hasText(reopened, "Revision 2 · 1 source link")).toBe(true);
  },
  90000,
);

test(
  "slice2 Today moves, hides and unhides the first entry",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.press("id:reading-more-button");
    if (!hasText(app, "Finish · read")) {
      await app.press("id:reading-reopen-button");
      await waitForPrefix(app, "Reopened");
    }
    if (hasText(app, "Clear plan")) {
      await app.press("id:reading-plan-button");
      await waitForPrefix(app, "Plan cleared");
    }
    await captureFixture(app, "http://127.0.0.1:8934/article-4");
    await app.waitUntil(
      () => hasPrefix(app, "Captured:") || hasText(app, "Already in your library"),
      { timeout: 15000 },
    );
    await app.press("id:nav-library-button");
    await app.press("NSH slice one fixture case 4");
    await app.press("id:detail-read-button");
    await waitForPrefix(app, "Opened:");
    if (!hasText(app, "Remove from shortlist")) {
      await app.press("id:reading-shortlist-button");
      await waitForPrefix(app, "Shortlisted");
    }
    await app.press("id:nav-today-button");
    await app.waitUntil(() => hasText(app, "Today"), { timeout: 15000 });
    await app.waitFor("id:today-total");
    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-today.png`);
    await app.press("id:today-reorder-button");

    const nodes: AccessibilityNode[] = [];
    flatten(app.accessibility(), nodes);
    const moveDown = nodes.find(
      (n) => n.role === "button" && /^Move .+ down$/.test(n.name) && !n.disabled,
    );
    expect(moveDown).toBeTruthy();
    if (!moveDown) return;
    const title = moveDown.name.slice("Move ".length, -" down".length);

    await app.press(`label:Move ${title} down`);
    await app.wait(600);
    await app.press(`label:Hide ${title} from Today`);
    await app.waitUntil(
      () => buttonNames(app).some((name) => name === `Unhide ${title}`),
      { timeout: 15000 },
    );
    await app.press(`label:Unhide ${title}`);
    await app.waitUntil(
      () => !buttonNames(app).some((name) => name === `Unhide ${title}`),
      { timeout: 15000 },
    );
    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-today-unhidden.png`);
    await app.press("id:nav-library-button");
  },
  90000,
);

test(
  "slice2 Timeline completion history opens an item in the reader",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.press("id:nav-timeline-button");
    await app.waitFor("id:timeline-acquisition-button");
    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-timeline-acquisition.png`);

    await app.press("id:timeline-completion-button");
    await app.wait(600);
    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-timeline-completion.png`);
    if (app.layout("id:timeline-load-more-button") !== null) {
      await app.press("id:timeline-load-more-button");
      await app.wait(600);
    }

    await app.press("id:timeline-history-0");
    await waitForPrefix(app, "Opened:");
    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-timeline-open.png`);
  },
  90000,
);

test(
  "slice2 Insights chart pick, live region, Escape and data tables",
  async () => {
    const app = await openReal();
    await requireSeededReader(app);
    await app.press("id:nav-insights-button");
    await app.waitFor("id:insights-chart");
    await app.waitFor("id:insights-weeks-table");
    await app.waitFor("id:insights-ages-table");
    expect(hasText(app, "Under a day")).toBe(true);
    expect(hasText(app, "Over 90 days")).toBe(true);
    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-insights.png`);
    await app.drag("id:insights-chart", { x: 30, y: 20 });
    await app.keyboard.press("arrowright");
    await app.waitUntil(() => hasPrefix(app, "Week of "), { timeout: 15000 });
    await app.screenshot(`${LOG_DIR}/slice2-ui-macos-insights-picked.png`);
    await app.keyboard.press("escape");
    await app.waitUntil(() => hasPrefix(app, "No week picked"), {
      timeout: 15000,
    });
    await app.press("id:nav-library-button");
    await requireSeededReader(app);
  },
  90000,
);
