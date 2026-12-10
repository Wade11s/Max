import { spawn } from "process";
import { agentError, ENV_BINARY, type TransportFactory } from "./types";

// The real NSH transport. NSH `process.spawn` has no per-child env option,
// so a request with env spawns through /usr/bin/env with explicit
// KEY=value assignments ahead of the agent binary. That is the same
// selection the legacy Go transport made with spawnEnv, without a shell.
export const spawnTransportFactory: TransportFactory = (request) => {
  let child;
  try {
    const entries = Object.entries(request.env ?? {});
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
