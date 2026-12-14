import { open, test } from "nsh/test";

for (const reducedMotion of [false, true]) {
  const label = reducedMotion ? "reduced-motion" : "normal-motion";
  test(`dialog video ${label}`, async () => {
    const app = await open("../App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      network: "live",
      reducedMotion,
    });
    await app.waitFor("id:capture-button");
    console.log(`WINDOW_SCALE ${label} ${app.window("main").state()?.scaleFactor ?? 1}`);
    console.log(`VIDEO_ARM ${label} ${Date.now()}`);
    await app.wait(3000);
    console.log(`VIDEO_PRESS ${label} ${Date.now()}`);
    await app.press("id:capture-button");
    await app.waitFor("Capture a URL");
    await app.wait(2500);
    console.log(`VIDEO_DONE ${label} ${Date.now()}`);
  }, 45000);
}
