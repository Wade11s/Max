import { expect, open, test } from "nsh/test";
import { seedMacStore } from "./seed-store";

type OpenedApp = Awaited<ReturnType<typeof open>>;
const EVIDENCE_DIR = "../docs/pstack/ui-final-replica/evidence/native";
async function shot(app: OpenedApp, name: string): Promise<void> {
  await app.wait(200);
  await app.screenshot(`${EVIDENCE_DIR}/${name}.png`);
}

async function waitReader(app: OpenedApp): Promise<void> {
  await app.waitFor("id:reader-text-1");
  await app.waitFor("id:inspector-tabs");
}

test("final replica real AppKit light dark wide and narrow frames", async () => {
  await seedMacStore();
  const app = await open("../App.tsx", {
    width: 1440,
    height: 900,
    platform: "macos",
    network: "live",
    colorScheme: "light",
    reducedMotion: true,
  });
  await waitReader(app);
  expect(app.layout("id:left-pane")?.width).toBe(216);
  expect(app.layout("id:details-pane")?.width).toBe(344);
  const lightSidebar = app.viewStyle("id:left-pane")?.backgroundColor ?? null;
  expect(lightSidebar).toBeTruthy();
  await shot(app, "reader-light-1440x900");
  const lightTextWidth = app.layout("id:reader-text-0")?.width ?? 0;
  await app.drag("id:reader-text-0", { x: Math.max(30, Math.round(lightTextWidth * 0.2)) });
  await app.waitFor("id:selection-toolbar");
  await shot(app, "reader-selection-light-1440x900");
  await app.press("id:clear-selection-button");
  await app.press("id:reading-shortlist-button");

  await app.press("id:nav-library-button");
  await app.waitFor("id:library-view");
  await shot(app, "library-light-1440x900");
  await app.press("id:nav-inbox-button");
  await app.waitFor("id:inbox-view");
  await shot(app, "inbox-light-1440x900");
  await app.press("id:nav-notes-button");
  await app.waitFor("id:notes-overview");
  await shot(app, "notes-light-1440x900");
  await app.press("id:nav-today-button");
  await app.waitFor("id:today-week-strip");
  await shot(app, "today-light-1440x900");

  await app.setColorScheme("dark");
  await app.waitUntil(
    () => (app.viewStyle("id:left-pane")?.backgroundColor ?? null) !== lightSidebar,
    { timeout: 15000 },
  );
  await shot(app, "today-dark-1440x900");
  await app.press("id:nav-library-button");
  await app.waitFor("id:library-view");
  await shot(app, "library-dark-1440x900");
  await app.press("id:detail-read-button");
  await waitReader(app);
  await shot(app, "reader-dark-1440x900");
  const darkTextWidth = app.layout("id:reader-text-0")?.width ?? 0;
  await app.drag("id:reader-text-0", { x: Math.max(30, Math.round(darkTextWidth * 0.2)) });
  await app.waitFor("id:selection-toolbar");
  await shot(app, "reader-selection-dark-1440x900");
  await app.press("id:clear-selection-button");

  await app.setViewport(960, 600);
  await app.waitUntil(() => app.layout("id:details-pane") === null, { timeout: 15000 });
  expect(app.layout("id:left-pane")?.width).toBe(216);
  await shot(app, "reader-dark-960x600");
  await app.press("id:nav-today-button");
  await app.waitFor("id:today-scroll");
  await shot(app, "today-dark-960x600");
  await app.press("id:nav-library-button");
  await app.waitFor("id:library-view");
  await shot(app, "library-dark-960x600");

  await app.setColorScheme("light");
  await app.waitUntil(
    () => (app.viewStyle("id:left-pane")?.backgroundColor ?? null) === lightSidebar,
    { timeout: 15000 },
  );
  await shot(app, "library-light-960x600");
  await app.press("id:details-button");
  await app.waitUntil(() => app.layout("id:details-overlay")?.width === 344, { timeout: 15000 });
  await shot(app, "library-details-light-960x600");
  await app.press("id:close-details-button");
  await app.press("id:nav-today-button");
  await app.waitFor("id:today-scroll");
  await shot(app, "today-light-960x600");

  await app.press("id:nav-library-button");
  await app.press("NSH slice one fixture");
  await app.press("id:details-button");
  await app.waitFor("id:details-overlay");
  await app.press("id:detail-read-button");
  await waitReader(app);
  await app.press("id:close-details-button");
  await shot(app, "reader-light-960x600");

}, 120000);
