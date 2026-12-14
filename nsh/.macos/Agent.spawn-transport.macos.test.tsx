import { expect, open, test } from "nsh/test";
import { homedir } from "os";
import { agentProcessPath } from "../src/agent/spawn-transport";
import { FX_BINARY, PI_BINARY } from "../src/agent/types";

test("default Agent binaries resolve by name instead of an account path", () => {
  expect(PI_BINARY).toBe("pi");
  expect(FX_BINARY).toBe("fx");
  const path = agentProcessPath();
  const home = homedir();
  expect(path).toContain(`${home}/.local/bin`);
  expect(path).toContain(`${home}/.pi/agent/bin`);
  expect(path).toContain("/usr/bin");

  const overridePath = agentProcessPath("/tmp/custom-agent-home");
  expect(overridePath.startsWith("/tmp/custom-agent-home/.local/bin:/tmp/custom-agent-home/.pi/agent/bin:")).toBe(true);
});

test("the process transport supplies its home-derived PATH through env", async () => {
  const app = await open("../test-fixtures/ProcessApp.tsx", {
    width: 800,
    height: 600,
    platform: "macos",
  });
  await app.waitFor("id:process-result");
  await app.waitUntil(
    () => app.texts().some((text) => text.startsWith("PATH=") || text.startsWith("ERROR:")),
    { timeout: 15000 },
  );
  expect(app.texts()).toContain(`PATH=${agentProcessPath()}`);
});
