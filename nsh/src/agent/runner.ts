// Connects one core Agent task to one provider adapter attempt: build the
// prompt, run, stream, parse the envelope, resolve citations, and settle the
// task. The service stays the only owner of the task store.

import {
  isTaskKind,
  type ChatMessage,
  type ReadingRecommendationRecord,
  type Relation,
  type Summary,
  type TagOperationOutcome,
  type TaskKind,
} from "../core/types";
import type {
  AgentTask,
  CancelTaskInput,
  CompleteChatTaskInput,
  CompleteChatTaskOutcome,
  CompleteRelationsTaskInput,
  CompleteRelationsTaskOutcome,
  CompleteSummaryTaskInput,
  CompleteSummaryTaskOutcome,
  FailTaskInput,
  ReconcileTasksOutcome,
  RegenerateTaskInput,
  StartTaskInput,
  StreamTaskTextInput,
  SubmitTaskInput,
  SubmitTaskOutcome,
} from "../core/types";
import { runFxTask } from "./fx";
import {
  parseResult,
  replyCitations,
  streamedMessage,
  type AgentSourceBlock,
  type ParsedAgentResult,
} from "./output";
import { runPiTask } from "./pi";
import { cleanupFxAttemptWorkdir } from "./workdir";
import { buildPrompt, type PromptContext, type PromptNonce } from "./prompts";
import {
  AGENT_ERROR_CODES,
  AgentAdapterError,
  agentError,
  type AgentErrorCode,
  type AgentEvent,
  type AgentRunOptions,
  type AgentRunResult,
  type AgentTaskInput,
} from "./types";

export type AgentName = "pi" | "fx";

export type AgentLanguage = "zh-Hans" | "en";

export const TASK_BUDGET_MS: Readonly<Record<TaskKind, number>> = {
  summarize: 120_000,
  chat: 120_000,
  discover_relations: 240_000,
};

const COMMIT_FAILED_CODE = "commit_failed";
const COMMIT_FAILED_MESSAGE = "the result could not be stored";

// The slice of ReaderService the runner drives. Keeping it structural lets
// the service stay the single owner of the task store while tests inject a
// real service or a narrow stand-in.
export type AgentTaskStore = {
  submitTask(input: SubmitTaskInput): Promise<SubmitTaskOutcome>;
  regenerateTask(input: RegenerateTaskInput): Promise<SubmitTaskOutcome>;
  startTask(input: StartTaskInput): Promise<AgentTask>;
  streamTaskText(input: StreamTaskTextInput): Promise<AgentTask>;
  cancelTask(input: CancelTaskInput): Promise<AgentTask>;
  failTask(input: FailTaskInput): Promise<AgentTask>;
  completeSummaryTask(
    input: CompleteSummaryTaskInput,
  ): Promise<CompleteSummaryTaskOutcome>;
  completeChatTask(input: CompleteChatTaskInput): Promise<CompleteChatTaskOutcome>;
  completeRelationsTask(
    input: CompleteRelationsTaskInput,
  ): Promise<CompleteRelationsTaskOutcome>;
  getTask(taskId: string): Promise<AgentTask>;
  reconcileTasks(): Promise<ReconcileTasksOutcome>;
};

export type AgentRunnerAdapter = (
  input: AgentTaskInput,
  options?: AgentRunOptions,
) => Promise<AgentRunResult>;

export type AgentRunRequest = {
  kind: TaskKind;
  agentId: AgentName;
  provider: string;
  modelId: string;
  language: AgentLanguage;
  idempotencyKey: string;
  contentId: string;
  context: PromptContext;
};

export type AgentAdapterSeams = {
  cwd?: string | null;
  agentDir?: string;
  homeDir?: string;
  binary?: string;
};

export type AgentStreamCallbacks = {
  onTextDelta?: (taskId: string, delta: string) => void;
  onStreamedReply?: (taskId: string, reply: string) => void;
};

export type AgentRunCallOptions = AgentAdapterSeams &
  AgentStreamCallbacks & {
    regenerate?: boolean;
    // An external stop aborts the attempt but leaves the task running so
    // restart reconciliation records it as interrupted.
    signal?: AbortSignal;
  };

export type AgentRunOutcome = {
  task: AgentTask;
  created: boolean;
  ran: boolean;
  summary?: Summary;
  message?: ChatMessage;
  relations?: Relation[];
  recommendations?: ReadingRecommendationRecord[];
  tagOperations?: TagOperationOutcome[];
};

export type AgentRunnerOptions = {
  service: AgentTaskStore;
  adapters?: Partial<Record<AgentName, AgentRunnerAdapter>>;
  nonce?: PromptNonce;
  firstResponseTimeoutMs?: number;
  timeoutMs?: number;
  timeoutByKindMs?: Partial<Record<TaskKind, number>>;
  cancelGraceMs?: number;
  cwd?: string | null;
  agentDir?: string;
  homeDir?: string;
  binaries?: Partial<Record<AgentName, string>>;
  dataDir?: string;
  onTextDelta?: (taskId: string, delta: string) => void;
  onStreamedReply?: (taskId: string, reply: string) => void;
};

type AttemptReason = "cancel" | "shutdown" | null;

type ActiveAttempt = {
  controller: AbortController;
  reason: AttemptReason;
  done: Promise<void>;
};

type StreamState = {
  chat: boolean;
  raw: string;
  firstStamp: Promise<void> | null;
  onTextDelta: ((taskId: string, delta: string) => void) | undefined;
  onStreamedReply: ((taskId: string, reply: string) => void) | undefined;
};

function isCoreConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  return (error as { code?: unknown }).code === "conflict";
}

function isAgentName(value: unknown): value is AgentName {
  return value === "pi" || value === "fx";
}

function isLanguage(value: unknown): value is AgentLanguage {
  return value === "zh-Hans" || value === "en";
}

function validateRequest(request: AgentRunRequest): void {
  if (typeof request !== "object" || request === null) {
    throw agentError("invalid", "the task request is missing");
  }
  if (!isTaskKind(request.kind)) {
    throw agentError("invalid", "the task kind is invalid");
  }
  if (!isAgentName(request.agentId)) {
    throw agentError("invalid", "the task names an unknown agent");
  }
  if (typeof request.provider !== "string" || !/^[^\s]+$/.test(request.provider)) {
    throw agentError("invalid", "the task target provider is invalid");
  }
  if (typeof request.modelId !== "string" || !/^[^\s]+$/.test(request.modelId)) {
    throw agentError("invalid", "the task target model is invalid");
  }
  if (!isLanguage(request.language)) {
    throw agentError("invalid", "the task language is invalid");
  }
  if (typeof request.idempotencyKey !== "string" || request.idempotencyKey === "") {
    throw agentError("invalid", "the task idempotency key is empty");
  }
  if (typeof request.contentId !== "string" || request.contentId === "") {
    throw agentError("invalid", "the task content is empty");
  }
  if (typeof request.context !== "object" || request.context === null) {
    throw agentError("invalid", "the task context is missing");
  }
}

function isAgentErrorCode(value: unknown): value is AgentErrorCode {
  return typeof value === "string" && AGENT_ERROR_CODES.some((code) => code === value);
}

function adapterFailure(error: unknown): AgentAdapterError {
  if (error instanceof AgentAdapterError) return error;
  if (typeof error === "object" && error !== null) {
    const code = (error as { code?: unknown }).code;
    const message = (error as { message?: unknown }).message;
    if (isAgentErrorCode(code)) {
      return new AgentAdapterError(
        code,
        typeof message === "string" ? message : "the agent run failed",
      );
    }
  }
  return agentError("protocol", "the agent run failed");
}

function failureDetail(error: AgentAdapterError): string {
  const prefix = `${error.code}: `;
  const detail = error.message.startsWith(prefix)
    ? error.message.slice(prefix.length)
    : error.message;
  return detail === "" ? "the agent run failed" : detail;
}

export class AgentTaskRunner {
  private readonly service: AgentTaskStore;
  private readonly adapters: Record<AgentName, AgentRunnerAdapter>;
  private readonly nonce: PromptNonce | undefined;
  private readonly firstResponseTimeoutMs: number | undefined;
  private readonly timeoutMs: number | undefined;
  private readonly timeoutByKindMs: Partial<Record<TaskKind, number>>;
  private readonly cancelGraceMs: number | undefined;
  private readonly cwd: string | null;
  private readonly agentDir: string | undefined;
  private readonly homeDir: string | undefined;
  private readonly binaries: Partial<Record<AgentName, string>>;
  private readonly dataDir: string | undefined;
  private readonly onTextDelta: ((taskId: string, delta: string) => void) | undefined;
  private readonly onStreamedReply:
    | ((taskId: string, reply: string) => void)
    | undefined;
  private readonly active = new Map<string, ActiveAttempt>();

  constructor(options: AgentRunnerOptions) {
    if (typeof options !== "object" || options === null) {
      throw agentError("invalid", "the runner options are missing");
    }
    this.service = options.service;
    this.adapters = {
      pi: options.adapters?.pi ?? runPiTask,
      fx: options.adapters?.fx ?? runFxTask,
    };
    this.nonce = options.nonce;
    this.firstResponseTimeoutMs = options.firstResponseTimeoutMs;
    this.timeoutMs = options.timeoutMs;
    this.timeoutByKindMs = options.timeoutByKindMs ?? {};
    this.cancelGraceMs = options.cancelGraceMs;
    this.cwd = options.cwd ?? null;
    this.agentDir = options.agentDir;
    this.homeDir = options.homeDir;
    this.binaries = options.binaries ?? {};
    this.dataDir = options.dataDir;
    this.onTextDelta = options.onTextDelta;
    this.onStreamedReply = options.onStreamedReply;
  }

  async run(
    request: AgentRunRequest,
    callOptions: AgentRunCallOptions = {},
  ): Promise<AgentRunOutcome> {
    validateRequest(request);
    const prompt = buildPrompt(
      { kind: request.kind, language: request.language, context: request.context },
      this.nonce,
    );
    const identity = {
      kind: request.kind,
      agentId: request.agentId,
      provider: request.provider,
      modelId: request.modelId,
      language: request.language,
      idempotencyKey: request.idempotencyKey,
      contentId: request.contentId,
    };
    // A chat submission records the visible user turn; regeneration keeps the
    // existing turns and never pushes another one.
    const question =
      request.kind === "chat" ? request.context.question?.trim() : undefined;
    const submission =
      callOptions.regenerate === true
        ? await this.service.regenerateTask(identity)
        : await this.service.submitTask({ ...identity, question });
    if (!submission.created && submission.task.state !== "queued") {
      return { task: submission.task, created: submission.created, ran: false };
    }

    let running: AgentTask;
    try {
      running = await this.service.startTask({ taskId: submission.task.id });
    } catch (error) {
      if (!isCoreConflict(error)) throw error;
      return {
        task: await this.service.getTask(submission.task.id),
        created: submission.created,
        ran: false,
      };
    }

    const attempt: ActiveAttempt = {
      controller: new AbortController(),
      reason: null,
      done: Promise.resolve(),
    };
    const onShutdown = (): void => {
      if (attempt.reason === null) attempt.reason = "shutdown";
      attempt.controller.abort();
    };
    const signal = callOptions.signal;
    if (signal !== undefined) {
      if (signal.aborted) onShutdown();
      else signal.addEventListener("abort", onShutdown, { once: true });
    }
    this.active.set(running.id, attempt);
    const done = this.attempt(
      running,
      request,
      prompt,
      submission.created,
      attempt,
      callOptions,
    );
    attempt.done = done.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await done;
    } finally {
      if (signal !== undefined) signal.removeEventListener("abort", onShutdown);
      if (this.active.get(running.id) === attempt) this.active.delete(running.id);
    }
  }

  async cancel(taskId: string): Promise<AgentTask> {
    const active = this.active.get(taskId);
    if (active === undefined) {
      try {
        return await this.service.cancelTask({ taskId });
      } catch (error) {
        if (!isCoreConflict(error)) throw error;
        return this.service.getTask(taskId);
      }
    }
    if (active.reason === null) active.reason = "cancel";
    active.controller.abort();
    await active.done;
    return this.service.getTask(taskId);
  }

  async reconcile(): Promise<AgentTask[]> {
    const outcome = await this.service.reconcileTasks();
    for (const task of outcome.interrupted) {
      try {
        await cleanupFxAttemptWorkdir(task.id, this.dataDir);
      } catch {
        // Cleanup must not mask task reconciliation or prevent startup.
      }
    }
    return outcome.interrupted;
  }

  activeTaskIds(): string[] {
    return [...this.active.keys()];
  }

  private budgetFor(kind: TaskKind): number {
    return this.timeoutMs ?? this.timeoutByKindMs[kind] ?? TASK_BUDGET_MS[kind];
  }

  private onEvent(taskId: string, event: AgentEvent, stream: StreamState): void {
    if (event.kind !== "text_delta" || event.text === "") return;
    stream.raw += event.text;
    if (stream.onTextDelta !== undefined) {
      try {
        stream.onTextDelta(taskId, event.text);
      } catch {
        // Streaming display is best effort; the stored answer decides.
      }
    }
    if (stream.chat && stream.onStreamedReply !== undefined) {
      try {
        stream.onStreamedReply(taskId, streamedMessage(stream.raw));
      } catch {
        // Streaming display is best effort; the stored answer decides.
      }
    }
    if (stream.firstStamp === null) {
      stream.firstStamp = this.stampFirstResult(taskId, event.text);
    }
  }

  // The first delta stamps firstResultAtMs; later deltas need no write.
  private async stampFirstResult(taskId: string, text: string): Promise<void> {
    try {
      await this.service.streamTaskText({ taskId, text });
    } catch {
      // The task may already be terminal (cancelled or failed); the
      // terminal transition, not streaming, decides the outcome.
    }
  }

  private async attempt(
    task: AgentTask,
    request: AgentRunRequest,
    prompt: string,
    created: boolean,
    attempt: ActiveAttempt,
    callOptions: AgentRunCallOptions,
  ): Promise<AgentRunOutcome> {
    const input: AgentTaskInput = {
      taskId: task.id,
      kind: task.kind,
      agentId: request.agentId,
      provider: task.provider,
      modelId: task.modelId,
      language: task.language,
      prompt,
      firstResponseTimeoutMs: this.firstResponseTimeoutMs,
      timeoutMs: this.budgetFor(task.kind),
    };
    const stream: StreamState = {
      chat: task.kind === "chat",
      raw: "",
      firstStamp: null,
      onTextDelta: callOptions.onTextDelta ?? this.onTextDelta,
      onStreamedReply: callOptions.onStreamedReply ?? this.onStreamedReply,
    };
    const runOptions: AgentRunOptions = {
      sink: (event) => this.onEvent(task.id, event, stream),
      signal: attempt.controller.signal,
      cwd: callOptions.cwd ?? this.cwd,
      agentDir: callOptions.agentDir ?? this.agentDir,
      homeDir: callOptions.homeDir ?? this.homeDir,
      binary: callOptions.binary ?? this.binaries[request.agentId],
      cancelGraceMs: this.cancelGraceMs,
    };
    let raw: AgentRunResult | null = null;
    let failure: AgentAdapterError | null = null;
    try {
      raw = await this.adapters[request.agentId](input, runOptions);
    } catch (error) {
      failure = adapterFailure(error);
    }
    if (stream.firstStamp !== null) await stream.firstStamp;

    if (attempt.reason === "cancel") {
      return { task: await this.terminateCancelled(task.id), created, ran: true };
    }
    if (attempt.reason === "shutdown") {
      return { task: await this.service.getTask(task.id), created, ran: true };
    }
    if (failure !== null) {
      const failed = await this.terminateFailure(task.id, failure.code, failureDetail(failure));
      return { task: failed, created, ran: true };
    }
    if (raw === null) {
      const failed = await this.terminateFailure(
        task.id,
        "protocol",
        "the agent run failed",
      );
      return { task: failed, created, ran: true };
    }
    if (raw.provider !== task.provider || raw.modelId !== task.modelId) {
      const failed = await this.terminateFailure(
        task.id,
        "model_mismatch",
        "the agent answered with another model",
      );
      return { task: failed, created, ran: true };
    }

    const blocks: AgentSourceBlock[] = request.context.blocks;
    let parsed: ParsedAgentResult;
    try {
      parsed = parseResult(
        task.kind,
        task.language,
        raw.text,
        blocks,
        (request.context.candidates ?? []).map((candidate) => ({
          contentId: candidate.contentId,
          blocks: candidate.blocks,
        })),
        (request.context.tagTargets ?? []).map((target) => target.resourceId),
      );
    } catch (error) {
      const outputError = adapterFailure(error);
      const failed = await this.terminateFailure(
        task.id,
        outputError.code,
        failureDetail(outputError),
      );
      return { task: failed, created, ran: true };
    }

    try {
      if (task.kind === "summarize") {
        const outcome = await this.service.completeSummaryTask({
          taskId: task.id,
          claims: parsed.claims.map((claim) => ({
            text: claim.text,
            citations: claim.citations.map((citation) => ({ ...citation })),
          })),
          partial: request.context.partial === true,
          coverage: request.context.coverage ?? "",
        });
        return {
          task: outcome.task,
          created,
          ran: true,
          summary: outcome.summary,
        };
      }
      if (task.kind === "discover_relations") {
        const outcome = await this.service.completeRelationsTask({
          taskId: task.id,
          proposals: parsed.relations.map((proposal) => ({
            targetId: proposal.target,
            relationType: proposal.type,
            rationale: proposal.rationale,
            fromVersionId: proposal.fromCitations[0]?.versionId ?? "",
            toVersionId: proposal.toCitations[0]?.versionId ?? "",
            citations: [
              ...proposal.fromCitations.map((citation) => ({
                side: "from" as const,
                ...citation,
              })),
              ...proposal.toCitations.map((citation) => ({
                side: "to" as const,
                ...citation,
              })),
            ],
          })),
          recommendations: parsed.recommendations.map((recommendation) => ({
            targetId: recommendation.target,
            reason: recommendation.reason,
          })),
          tagOperations: parsed.tagOperations.map((op) => ({ ...op })),
        });
        return {
          task: outcome.task,
          created,
          ran: true,
          relations: outcome.relations,
          recommendations: outcome.recommendations,
          tagOperations: outcome.tagOperations,
        };
      }
      const outcome = await this.service.completeChatTask({
        taskId: task.id,
        content: parsed.message,
        citations: replyCitations(parsed).map((citation) => ({ ...citation })),
      });
      return { task: outcome.task, created, ran: true, message: outcome.message };
    } catch (error) {
      if (isCoreConflict(error)) {
        return { task: await this.service.getTask(task.id), created, ran: true };
      }
      const failed = await this.terminateFailure(
        task.id,
        COMMIT_FAILED_CODE,
        COMMIT_FAILED_MESSAGE,
      );
      return { task: failed, created, ran: true };
    }
  }

  private async terminateCancelled(taskId: string): Promise<AgentTask> {
    try {
      return await this.service.cancelTask({ taskId });
    } catch (error) {
      if (!isCoreConflict(error)) throw error;
      return this.service.getTask(taskId);
    }
  }

  private async terminateFailure(
    taskId: string,
    errorCode: string,
    errorMessage: string,
  ): Promise<AgentTask> {
    try {
      return await this.service.failTask({ taskId, errorCode, errorMessage });
    } catch (error) {
      if (!isCoreConflict(error)) throw error;
      return this.service.getTask(taskId);
    }
  }
}
