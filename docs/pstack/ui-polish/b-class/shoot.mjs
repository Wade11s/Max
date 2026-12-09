// Throwaway: screenshot and measure the B-class prototype matrix. Rerun: ego-browser nodejs < .scratch/ui-b/shoot.mjs
const DIR = "/Users/hwj/Desktop/SI/Max/.worktrees/arena-ui-graft/.scratch/ui-b";
const fs = await import("node:fs/promises");
const PORT = (await fs.readFile(`${DIR}/port.txt`, "utf8")).trim();
await fs.mkdir(`${DIR}/shots`, { recursive: true });
const task = await taskSpace("ui-polish B-class prototype");
const page = (await task.pages())[0] ?? (await task.newPage());
console.log({ taskSpaceId: task.spaceId });
const out = [];
for (const item of ["L5", "ROW", "D3", "D4"]) for (const v of ["a", "b", "c"]) for (const w of [1440, 1024]) {
  const theme = "dark";
  await page.cdp("Emulation.setDeviceMetricsOverride", { width: w, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.goto(`http://127.0.0.1:${PORT}/index.html?${new URLSearchParams({ item, v, w, theme })}`, { timeout: 20000 });
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", undefined, { timeout: 10000 });
  await page.mouse.move(w - 5, 895);
  const name = `${item}-${v}-${w}-${theme}`;
  const m = await page.evaluate(() => window.__measure());
  await page.screenshot({ path: `${DIR}/shots/${name}.png` });
  const r = { ...m, shot: `shots/${name}.png` };
  if (item === "L5" && v === "b") {
    await page.evaluate(() => window.__open());
    r.open = await page.evaluate(() => window.__measure());
    await page.screenshot({ path: `${DIR}/shots/${name}-open.png` });
  }
  if (item === "ROW") {
    await page.hover("[data-row]:nth-child(2) [data-title]", { label: "hover second queue row" });
    await page.waitForTimeout(150);
    r.hover = await page.evaluate(() => window.__measure().visibleActsPerRow);
    await page.screenshot({ path: `${DIR}/shots/${name}-hover.png` });
  }
  out.push(r);
  console.log(name, JSON.stringify(r).slice(0, 400));
}
await page.cdp("Emulation.clearDeviceMetricsOverride", {});
await fs.writeFile(`${DIR}/measure.json`, JSON.stringify(out, null, 1));
console.log("DONE", out.length);
