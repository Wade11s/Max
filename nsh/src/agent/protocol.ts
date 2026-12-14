import { isTaskKind } from "../core/types";
import {
  AgentAdapterError,
  agentError,
  DEFAULT_CANCEL_GRACE_MS,
  DEFAULT_FIRST_RESPONSE_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  type AgentEvent,
  type AgentEventSink,
  type AgentRunOptions,
  type AgentTaskInput,
  type TransportFactory,
  type TransportRequest,
} from "./types";

export type ValidatedTaskInput = {
  provider: string;
  modelId: string;
  prompt: string;
  firstMs: number;
  totalMs: number;
};

function resolveTimeout(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw agentError("invalid", "the task deadlines are invalid");
  }
  return value;
}

export function validateTaskInput(
  input: AgentTaskInput,
  expectedAgentId: string,
): ValidatedTaskInput {
  if (typeof input !== "object" || input === null) {
    throw agentError("invalid", "the task input is missing");
  }
  if (typeof input.taskId !== "string" || input.taskId.trim() === "") {
    throw agentError("invalid", "the task input has no task");
  }
  if (input.agentId !== expectedAgentId) {
    throw agentError("invalid", "the task input names another agent");
  }
  if (!isTaskKind(input.kind)) {
    throw agentError("invalid", "the task kind is invalid");
  }
  if (input.language !== "zh-Hans" && input.language !== "en") {
    throw agentError("invalid", "the task language is invalid");
  }
  if (typeof input.provider !== "string" || !/^[^\s]+$/.test(input.provider)) {
    throw agentError("invalid", "the task target provider is invalid");
  }
  if (typeof input.modelId !== "string" || !/^[^\s]+$/.test(input.modelId)) {
    throw agentError("invalid", "the task target model is invalid");
  }
  if (typeof input.prompt !== "string" || input.prompt.trim() === "") {
    throw agentError("invalid", "the task prompt is empty");
  }
  const firstMs = resolveTimeout(
    input.firstResponseTimeoutMs,
    DEFAULT_FIRST_RESPONSE_TIMEOUT_MS,
  );
  const totalMs = resolveTimeout(input.timeoutMs, DEFAULT_TIMEOUT_MS);
  if (firstMs > totalMs) {
    throw agentError("invalid", "the task deadlines are invalid");
  }
  return {
    provider: input.provider,
    modelId: input.modelId,
    prompt: input.prompt,
    firstMs,
    totalMs,
  };
}

export function validateBinary(binary: string | undefined, fallback: string): string {
  if (binary === undefined) return fallback;
  if (typeof binary !== "string" || !/^[^\r\n\0]+$/.test(binary)) {
    throw agentError("invalid", "the agent binary is invalid");
  }
  return binary;
}

export function validateCancelGrace(options: AgentRunOptions): number {
  return resolveTimeout(options.cancelGraceMs, DEFAULT_CANCEL_GRACE_MS);
}

export function spawnTransport(
  factory: TransportFactory,
  request: TransportRequest,
): ReturnType<TransportFactory> {
  try {
    return factory(request);
  } catch (error) {
    if (error instanceof AgentAdapterError) throw error;
    throw agentError("spawn_failed", "cannot start the agent process");
  }
}

export function emitSafe(sink: AgentEventSink | undefined, event: AgentEvent): void {
  if (sink === undefined) return;
  try {
    sink(event);
  } catch {
    // A sink must not break the protocol loop. Streaming is best effort;
    // the settled result remains authoritative.
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

export function parseJsonRecord(line: string, message: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw agentError("protocol", message);
  }
  if (!isRecord(parsed)) {
    throw agentError("protocol", message);
  }
  return parsed;
}

export type RaceTimer = {
  id: string;
  promise: Promise<void>;
  clear: () => void;
};

export function createTimer(id: string, ms: number): RaceTimer {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<void>((resolve) => {
    handle = setTimeout(resolve, ms);
  });
  return {
    id,
    promise,
    clear: () => {
      if (handle !== undefined) clearTimeout(handle);
    },
  };
}

type WaitToken = { cancelled: boolean };

export class LineQueue {
  private lines: string[] = [];
  private waiters = new Set<() => void>();
  private exitInfo: { code: number | null; signal: string | null } | null = null;

  push(line: string): void {
    this.lines.push(line);
    this.wake();
  }

  setExit(exit: { code: number | null; signal: string | null }): void {
    if (this.exitInfo !== null) return;
    this.exitInfo = exit;
    this.wake();
  }

  async next(token: WaitToken): Promise<string | null> {
    while (!token.cancelled) {
      if (this.lines.length > 0) return this.lines.shift() as string;
      if (this.exitInfo !== null) return null;
      await new Promise<void>((resolve) => {
        this.waiters.add(resolve);
      });
    }
    return null;
  }

  private wake(): void {
    const waiters = [...this.waiters];
    this.waiters.clear();
    for (const resolve of waiters) resolve();
  }
}

export type LineWait =
  | { type: "line"; line: string }
  | { type: "exit" }
  | { type: "aborted" }
  | { type: "timer"; id: string };

export async function waitForLine(
  queue: LineQueue,
  signal: AbortSignal | null,
  timers: readonly RaceTimer[],
): Promise<LineWait> {
  const token: WaitToken = { cancelled: false };
  const racers: Promise<LineWait>[] = [
    queue.next(token).then((line): LineWait =>
      line === null ? { type: "exit" } : { type: "line", line },
    ),
  ];
  for (const timer of timers) {
    racers.push(timer.promise.then((): LineWait => ({ type: "timer", id: timer.id })));
  }
  let onAbort: (() => void) | null = null;
  if (signal !== null) {
    racers.push(
      new Promise<LineWait>((resolve) => {
        if (signal.aborted) {
          resolve({ type: "aborted" });
          return;
        }
        onAbort = () => resolve({ type: "aborted" });
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    );
  }
  try {
    return await Promise.race(racers);
  } finally {
    token.cancelled = true;
    if (signal !== null && onAbort !== null) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}
