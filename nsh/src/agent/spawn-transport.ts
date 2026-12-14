import { homedir } from "os";
import { spawn } from "process";
import { agentError, ENV_BINARY, type TransportFactory } from "./types";

export function agentProcessPath(homeDir?: string): string {
  const homes = [
    homeDir?.trim() ?? "",
    process.env.MAX_AGENT_HOME_DIR?.trim() ?? "",
    homedir(),
  ].filter((entry, index, list) => entry !== "" && list.indexOf(entry) === index);
  const raw = [
    ...homes.flatMap((home) => [`${home}/.local/bin`, `${home}/.pi/agent/bin`]),
    ...(process.env.PATH ?? "").split(":"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  const deduped: string[] = [];
  for (const entry of raw) {
    if (entry !== "" && !deduped.includes(entry)) deduped.push(entry);
  }
  return deduped.join(":");
}

// NSH `process.spawn` has no per-child env option, so every request
// spawns through /usr/bin/env with explicit KEY=value assignments. No shell.
export const spawnTransportFactory: TransportFactory = (request) => {
  let child;
  try {
    const entries = Object.entries({
      PATH: agentProcessPath(request.env?.HOME),
      ...(request.env ?? {}),
    });
    const command = entries.length > 0 ? ENV_BINARY : request.command;
    const args =
      entries.length > 0
        ? [...entries.map(([key, value]) => `${key}=${value}`), request.command, ...request.args]
        : [...request.args];
    child = spawn(command, args, {
      stdin: "pipe",
      lines: true,
      cwd: request.cwd ?? null,
    });
  } catch {
    throw agentError("spawn_failed", "cannot start the agent process");
  }

  let exited = false;
  child.on("exit", () => {
    exited = true;
  });

  return {
    writeLine: (line) => {
      child.write(`${line}\n`);
    },
    onLine: (handler) => {
      child.on("stdout", handler);
    },
    onExit: (handler) => {
      child.on("exit", (result) => {
        handler({ code: result.code ?? null, signal: result.signal ?? null });
      });
    },
    close: () => {
      try {
        child.end();
      } catch {
        // The process is already gone.
      }
      if (!exited) {
        try {
          child.kill();
        } catch {
          // The process is already gone.
        }
      }
    },
  };
};
