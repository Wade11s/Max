// The few Node APIs design.test.ts uses. The frontend ships no @types/node and
// package.json takes no new dependencies.
declare module "node:child_process" {
  export function spawnSync(
    command: string,
    args: string[],
    options: { encoding: "utf8"; cwd?: string },
  ): { status: number | null; stdout: string; stderr: string };
}

declare module "node:path" {
  export function join(...parts: string[]): string;
}

declare const process: { execPath: string; cwd(): string };
