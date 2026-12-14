import { expect, open, test } from "nsh/test";

for (const reducedMotion of [false, true]) {
  const label = reducedMotion ? "reduced-motion" : "normal-motion";
  test(`dialog and buttons work under ${label}`, async () => {
    const app = await open("../App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      network: "live",
      reducedMotion,
    });
    await app.waitFor("id:capture-button");
    await app.press("id:capture-button");
    await app.waitFor("Capture a URL");
    expect(app.texts()).toContain("Capture a URL");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.texts().includes("Capture a URL"), {
      timeout: 5000,
    });
  }, 45000);
}
