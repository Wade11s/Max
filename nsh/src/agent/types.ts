import type { TaskKind } from "../core/types";

export const AGENT_ERROR_CODES = [
  "invalid",
  "spawn_failed",
  "first_response_timeout",
  "timeout",
  "model_mismatch",
  "protocol",
  "unsupported_disposition",
  "provider_failed",
  "auth_required",
  "no_settlement",
  "invalid_output",
  "cancelled",
] as const;

export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[number];

export class AgentAdapterError extends Error {
  readonly code: AgentErrorCode;
  constructor(code: AgentErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "AgentAdapterError";
    this.code = code;
  }
}

// Messages are fixed strings. Provider frames, prompts, and provider
// responses never enter an error, so copied logs cannot leak task content.
export function agentError(code: AgentErrorCode, message: string): AgentAdapterError {
  return new AgentAdapterError(code, message);
}

export function cancelledError(): AgentAdapterError {
  return agentError("cancelled", "the task was cancelled");
}

export type AgentEvent =
  | { kind: "identity"; provider: string; modelId: string }
  | { kind: "first_text"; text: string; elapsedMs: number }
  | { kind: "text_delta"; text: string };

export type AgentEventSink = (event: AgentEvent) => void;

export type AgentRunResult = {
  text: string;
  provider: string;
  modelId: string;
  responseModel: string;
  stopReason: string;
  firstResultMs: number;
  durationMs: number;
};

export type AgentTaskInput = {
  taskId: string;
  kind: TaskKind;
  agentId: string;
  provider: string;
  modelId: string;
  language: string;
  prompt: string;
  firstResponseTimeoutMs?: number;
  timeoutMs?: number;
};

export type SpawnExit = {
  code: number | null;
  signal: string | null;
};

export type LineTransport = {
  writeLine: (line: string) => void;
  onLine: (handler: (line: string) => void) => void;
  onExit: (handler: (exit: SpawnExit) => void) => void;
  close: () => void;
};

export type TransportRequest = {
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>>;
  cwd?: string | null;
};

export type TransportFactory = (request: TransportRequest) => LineTransport;

export type AgentRunOptions = {
  transportFactory?: TransportFactory;
  sink?: AgentEventSink;
  signal?: AbortSignal;
  binary?: string;
  cwd?: string | null;
  cancelGraceMs?: number;
  agentDir?: string;
  homeDir?: string;
};

export const DEFAULT_FIRST_RESPONSE_TIMEOUT_MS = 30_000;
export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_CANCEL_GRACE_MS = 10_000;

export const PI_BINARY = "/Users/hwj/.pi/agent/bin/pi";
export const FX_BINARY = "/Users/hwj/.local/bin/fx";
export const ENV_BINARY = "/usr/bin/env";

export const PI_ISOLATION_ARGS = [
  "--mode",
  "rpc",
  "--no-session",
  "--no-tools",
  "--no-extensions",
  "--no-mcp",
  "--no-skills",
  "--no-prompt-templates",
  "--no-context-files",
  "--no-approve",
  "--thinking",
  "off",
] as const;

export function piSpawnArgs(provider: string, modelId: string): string[] {
  return [...PI_ISOLATION_ARGS, "--model", `${provider}/${modelId}`];
}

export const FX_SPAWN_ARGS = ["acp", "--permission-mode", "ask"] as const;
