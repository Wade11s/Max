import { mkdir, readdir, rmdir, unlink } from "fs/promises";
import { agentError } from "./types";

export type FxAttemptWorkdir = {
  path: string;
  cleanup: () => Promise<void>;
};

const TASK_ID = /^tk_[0-9a-z]+$/;

function attemptPath(dataDir: string, taskId: string): string {
  if (!TASK_ID.test(taskId)) {
    throw agentError("invalid", "fx task id is malformed");
  }
  return `${dataDir}/agent-attempts/${taskId}`;
}

async function removeTree(path: string): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => null);
  if (entries === null) {
    await unlink(path).catch(() => undefined);
    return;
  }
  for (const entry of entries) {
    const child = `${path}/${entry.name}`;
    if (entry.isDirectory()) await removeTree(child);
    else await unlink(child).catch(() => undefined);
  }
  await rmdir(path).catch(() => undefined);
}

export function prepareFxExplicitWorkdir(cwd: string): FxAttemptWorkdir {
  if (!cwd.startsWith("/")) {
    throw agentError("invalid", "fx working directory must be absolute");
  }
  return { path: cwd, cleanup: async () => undefined };
}

export async function cleanupFxAttemptWorkdir(taskId: string, dataDirOverride?: string): Promise<void> {
  const dataDir = dataDirOverride ?? process.dataDir ?? process.env.MAX_READER_DATA_DIR ?? null;
  if (dataDir === null || !dataDir.startsWith("/")) return;
  await removeTree(attemptPath(dataDir, taskId));
}

export async function prepareFxAttemptWorkdir(
  taskId: string,
  explicitCwd: string | null | undefined,
): Promise<FxAttemptWorkdir> {
  if (explicitCwd !== undefined && explicitCwd !== null) {
    return prepareFxExplicitWorkdir(explicitCwd);
  }
  const dataDir = process.dataDir ?? process.env.MAX_READER_DATA_DIR ?? null;
  if (dataDir === null || !dataDir.startsWith("/")) {
    throw agentError("spawn_failed", "fx has no isolated application data directory");
  }
  const root = `${dataDir}/agent-attempts`;
  const path = attemptPath(dataDir, taskId);
  try {
    await mkdir(root, { recursive: true });
    await mkdir(path);
  } catch {
    throw agentError("spawn_failed", "cannot create an isolated fx attempt directory");
  }
  return {
    path,
    cleanup: async () => {
      await removeTree(path);
    },
  };
}
