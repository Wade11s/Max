import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// bun run test runs from the repository root.
const ROOT = process.cwd();

function run(script: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [join(ROOT, "tools/design", script), ...args], {
    encoding: "utf8",
    cwd: ROOT,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe("design tokens", () => {
  it("keeps tokens.css generated, in gamut, and above the contrast floors", () => {
    const result = run("tokens.mjs", "--check");
    expect(result.output).toContain("tokens.css is current");
    expect(result.status).toBe(0);
  });

  it("keeps design literals out of component styles and code", () => {
    const result = run("lint-literals.mjs");
    expect(result.output).toContain("no design literals");
    expect(result.status).toBe(0);
  });
});
