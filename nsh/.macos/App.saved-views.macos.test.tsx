import { expect, open, test } from "nsh/test";

const LOG_DIR = "../.scratch/nsh-migration/logs";
const MAIN_TITLE = "NSH slice one fixture";
const hasText = (app: Awaited<ReturnType<typeof open>>, text: string): boolean =>
  app.texts().some((value) => value === text);
const waitForText = async (app: Awaited<ReturnType<typeof open>>, text: string): Promise<void> => {
  await app.waitUntil(() => hasText(app, text), { timeout: 15000 });
};

test("macOS saved views filter, save, apply, pin and delete through the real service", async () => {
  const app = await open("../App.tsx", {
    width: 1440,
    height: 900,
    platform: "macos",
    network: "live",
  });
  await app.waitFor("id:library-controls");
  await app.press("id:capture-button");
  await app.waitFor("label:URL");
  await app.type("label:URL", "http://127.0.0.1:8934/article");
  await app.press("id:capture-submit-button");
  await app.waitUntil(() => app.texts().some((value) => value.startsWith("Captured:")), { timeout: 15000 });
  await app.press(MAIN_TITLE);
  await app.waitFor("id:reader-surface");
  const stamp = Date.now();
  const allName = `All macOS ${stamp}`;
  const unreadName = `Unread macOS ${stamp}`;

  await app.type("label:Saved view name", allName);
  await app.press("id:save-current-view-button");
  await app.waitFor(`label:Apply saved view ${allName}`);
  await app.press(`label:Pin ${allName}`);
  await app.waitFor(`label:Unpin ${allName}`);

  await app.press("label:Reading state");
  await app.press("text:Unread");
  await waitForText(app, "No items yet. Capture a URL to begin.");
  await app.type("label:Saved view name", unreadName);
  await app.press("id:save-current-view-button");
  await app.waitFor(`label:Apply saved view ${unreadName}`);

  await app.press("id:clear-library-filters");
  await app.waitUntil(() => !hasText(app, "No items yet. Capture a URL to begin."), { timeout: 15000 });
  await app.press(`label:Apply saved view ${unreadName}`);
  await waitForText(app, "No items yet. Capture a URL to begin.");
  await app.press("id:clear-library-filters");
  await app.waitUntil(() => !hasText(app, "No items yet. Capture a URL to begin."), { timeout: 15000 });

  await app.press(`label:Delete saved view ${unreadName}`);
  await app.waitUntil(() => !app.texts().includes(unreadName), { timeout: 15000 });
  await app.press(`label:Delete saved view ${allName}`);
  await app.waitUntil(() => !app.texts().includes(allName), { timeout: 15000 });
  expect(hasText(app, MAIN_TITLE)).toBe(true);
  await app.screenshot(`${LOG_DIR}/saved-views-macos.png`);
}, 120000);
