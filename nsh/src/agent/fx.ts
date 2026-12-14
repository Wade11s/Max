import {
  asRecord,
  createTimer,
  emitSafe,
  LineQueue,
  parseJsonRecord,
  spawnTransport,
  validateBinary,
  validateCancelGrace,
  validateTaskInput,
  waitForLine,
  type RaceTimer,
} from "./protocol";
import { spawnTransportFactory } from "./spawn-transport";
import { prepareFxAttemptWorkdir, prepareFxExplicitWorkdir } from "./workdir";
import {
  agentError,
  cancelledError,
  FX_BINARY,
  FX_SPAWN_ARGS,
  type AgentRunOptions,
  type AgentRunResult,
  type AgentTaskInput,
} from "./types";

const ENVELOPE_OPEN = "<final_json>";

const IGNORED_SESSION_UPDATES = new Set([
  "agent_thought_chunk",
  "user_message_chunk",
  "available_commands_update",
  "session_info_update",
  "usage_update",
  "current_mode_update",
  "config_option_update",
]);

const REFUSED_WITH_FAILURE = new Set([
  "session/request_permission",
  "elicitation/create",
  "fs/read_text_file",
  "fs/write_text_file",
  "terminal/create",
]);

const REFUSED_WITHOUT_FAILURE = new Set([
  "terminal/kill",
  "terminal/output",
  "terminal/release",
  "terminal/wait_for_exit",
]);

type FxMessage =
  | { kind: "response"; id: string | number; result: unknown; error: unknown }
  | { kind: "notification"; method: string; params: unknown }
  | { kind: "request"; id: string | number; method: string; params: unknown };

function parseFxMessage(line: string): FxMessage {
  const record = parseJsonRecord(line, "fx wrote a record that is not JSON");
  if (record.jsonrpc !== "2.0") {
    throw agentError("protocol", "fx wrote a record that is not JSON-RPC 2.0");
  }
  if (typeof record.method === "string") {
    if ("id" in record) {
      if (typeof record.id !== "string" && typeof record.id !== "number") {
        throw agentError("protocol", "fx wrote a record that is not JSON-RPC 2.0");
      }
      return {
        kind: "request",
        id: record.id,
        method: record.method,
        params: record.params,
      };
    }
    return { kind: "notification", method: record.method, params: record.params };
  }
  if ("id" in record && (typeof record.id === "string" || typeof record.id === "number")) {
    const hasResult = "result" in record;
    const hasError = "error" in record;
    if (hasResult === hasError) {
      throw agentError("protocol", "fx wrote a malformed response");
    }
    return {
      kind: "response",
      id: record.id,
      result: hasResult ? record.result : undefined,
      error: hasError ? record.error : undefined,
    };
  }
  throw agentError("protocol", "fx wrote a record that is not JSON-RPC 2.0");
}

function mapResponseError(errorValue: unknown): never {
  const error = asRecord(errorValue);
  const code = typeof error?.code === "number" ? error.code : undefined;
  if (code === -32000) {
    throw agentError(
      "auth_required",
      "fx needs you to sign in before it can run a task",
    );
  }
  if (code === -32601) {
    throw agentError("protocol", "fx does not support a required ACP method");
  }
  if (code === -32800) {
    throw agentError("protocol", "fx cancelled the request unexpectedly");
  }
  throw agentError("provider_failed", "fx rejected the request");
}

export async function runFxTask(
  input: AgentTaskInput,
  options: AgentRunOptions = {},
): Promise<AgentRunResult> {
  const valid = validateTaskInput(input, "fx");
  const binary = validateBinary(options.binary, FX_BINARY);
  const cancelGraceMs = validateCancelGrace(options);
  const signal = options.signal ?? null;
  if (signal?.aborted) throw cancelledError();

  const workdir = options.cwd !== undefined && options.cwd !== null
    ? prepareFxExplicitWorkdir(options.cwd)
    : await prepareFxAttemptWorkdir(input.taskId, options.cwd);
  try {
  const factory = options.transportFactory ?? spawnTransportFactory;
  const transport = spawnTransport(factory, {
    command: binary,
    args: [...FX_SPAWN_ARGS],
    env: {
      FX_PROVIDER: valid.provider,
      FX_MODEL: valid.modelId,
      ...(options.agentDir ? { PI_CODING_AGENT_DIR: options.agentDir } : {}),
      ...(options.homeDir ? { HOME: options.homeDir } : {}),
    },
    cwd: workdir.path,
  });
  const queue = new LineQueue();
  transport.onLine((line) => queue.push(line));
  transport.onExit((exit) => queue.setExit(exit));

  const startedAt = Date.now();
  const firstTimer = createTimer("first", valid.firstMs);
  const totalTimer = createTimer("total", valid.totalMs);
  const graceTimers: RaceTimer[] = [];

  let nextId = 1;
  let sessionId = "";
  let recordedFailure: ReturnType<typeof agentError> | null = null;
  let accumulatedText = "";
  let sawEnvelopeText = false;
  let firstResultMs = 0;
  let promptStartedAt = startedAt;

  const recordFailure = (error: ReturnType<typeof agentError>): void => {
    if (recordedFailure === null) recordedFailure = error;
  };

  const writeMessage = (message: Record<string, unknown>): void => {
    transport.writeLine(JSON.stringify(message));
  };

  const sendRequest = (method: string, params: Record<string, unknown>): number => {
    const id = nextId;
    nextId += 1;
    try {
      writeMessage({ jsonrpc: "2.0", id, method, params });
    } catch {
      throw agentError("provider_failed", "fx rejected the request");
    }
    return id;
  };

  const sendNotification = (method: string, params: Record<string, unknown>): void => {
    try {
      writeMessage({ jsonrpc: "2.0", method, params });
    } catch {
      // A cancel notification is best effort. The grace path decides.
    }
  };

  const sendResponse = (id: string | number, result: Record<string, unknown>): void => {
    try {
      writeMessage({ jsonrpc: "2.0", id, result });
    } catch {
      // The transport is gone. Exit handling settles the run.
    }
  };

  const sendErrorResponse = (id: string | number): void => {
    try {
      writeMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: "unsupported" },
      });
    } catch {
      // The transport is gone. Exit handling settles the run.
    }
  };

  const appendText = (text: string): void => {
    accumulatedText += text;
    const isFirst = !sawEnvelopeText && accumulatedText.includes(ENVELOPE_OPEN);
    if (isFirst) {
      sawEnvelopeText = true;
      firstResultMs = Math.max(0, Date.now() - promptStartedAt);
      emitSafe(options.sink, {
        kind: "first_text",
        text,
        elapsedMs: firstResultMs,
      });
    }
    emitSafe(options.sink, { kind: "text_delta", text });
  };

  const handleSessionUpdate = (params: unknown): void => {
    const notification = asRecord(params);
    const update = asRecord(notification?.update);
    const kind = typeof update?.sessionUpdate === "string" ? update.sessionUpdate : "";
    if (kind === "agent_message_chunk") {
      const content = asRecord(update?.content);
      if (content === null || content.type !== "text" || typeof content.text !== "string") {
        recordFailure(
          agentError("protocol", "fx streamed content that is not text"),
        );
        return;
      }
      appendText(content.text);
      return;
    }
    if (IGNORED_SESSION_UPDATES.has(kind)) return;
    if (kind === "tool_call" || kind === "tool_call_update") {
      recordFailure(agentError("protocol", "fx tried to use a tool"));
      return;
    }
    recordFailure(
      agentError("protocol", "fx streamed an unsupported session update"),
    );
  };

  const handleAgentRequest = (message: Extract<FxMessage, { kind: "request" }>): void => {
    if (message.method === "session/request_permission") {
      recordFailure(
        agentError(
          "protocol",
          "fx asked for a permission this reader never grants",
        ),
      );
      sendResponse(message.id, { outcome: { outcome: "cancelled" } });
      return;
    }
    if (message.method === "elicitation/create") {
      recordFailure(
        agentError(
          "protocol",
          "fx asked for user input this reader never provides",
        ),
      );
      sendResponse(message.id, { decline: { action: "decline" } });
      return;
    }
    if (REFUSED_WITH_FAILURE.has(message.method)) {
      recordFailure(agentError("protocol", "fx tried to use a client capability"));
      sendErrorResponse(message.id);
      return;
    }
    if (REFUSED_WITHOUT_FAILURE.has(message.method)) {
      sendErrorResponse(message.id);
      return;
    }
    sendErrorResponse(message.id);
  };

  const handleNotification = (
    message: Extract<FxMessage, { kind: "notification" }>,
  ): void => {
    if (message.method === "session/update") {
      handleSessionUpdate(message.params);
    }
    // Other notifications carry no client capability we advertised.
  };

  const requireTarget = (optionsValue: unknown): void => {
    const optionsList = Array.isArray(optionsValue) ? optionsValue : [];
    const wants = [
      { id: "provider", value: valid.provider },
      { id: "model", value: valid.modelId },
    ];
    for (const want of wants) {
      let current: string | undefined;
      for (const entry of optionsList) {
        const option = asRecord(entry);
        if (option === null || option.type !== "select") continue;
        if (typeof option.id !== "string") continue;
        if (option.id.toLowerCase() !== want.id) continue;
        current = typeof option.currentValue === "string" ? option.currentValue : undefined;
        break;
      }
      if (current === undefined) {
        throw agentError("model_mismatch", "fx reported no selected target");
      }
      if (current !== want.value) {
        throw agentError("model_mismatch", "fx selected another target");
      }
    }
  };

  const waitForResponse = async (
    pendingId: number,
    firstPhase: boolean,
  ): Promise<unknown> => {
    for (;;) {
      if (signal?.aborted) throw cancelledError();
      const wait = await waitForLine(
        queue,
        signal,
        firstPhase ? [firstTimer] : [totalTimer],
      );
      if (wait.type === "aborted") throw cancelledError();
      if (wait.type === "timer" && wait.id === "first") {
        throw agentError(
          "first_response_timeout",
          "fx did not answer its first request in time",
        );
      }
      if (wait.type === "timer") {
        throw agentError("timeout", "fx did not answer in time");
      }
      if (wait.type === "exit") {
        throw agentError("provider_failed", "fx ended before answering");
      }
      const message = parseFxMessage(wait.line);
      if (message.kind === "notification") {
        handleNotification(message);
        continue;
      }
      if (message.kind === "request") {
        handleAgentRequest(message);
        continue;
      }
      if (message.id !== pendingId) {
        throw agentError("protocol", "fx answered an unexpected request");
      }
      if (message.error !== undefined) {
        if (signal?.aborted) throw cancelledError();
        return mapResponseError(message.error);
      }
      return message.result;
    }
  };

  const finishFromStopReason = (resultValue: unknown): AgentRunResult => {
    const result = asRecord(resultValue);
    const stopReason =
      result !== null && typeof result.stopReason === "string" ? result.stopReason : "";
    if (stopReason === "end_turn") {
      if (accumulatedText === "") {
        throw agentError("invalid_output", "fx returned no answer text");
      }
      return {
        text: accumulatedText,
        provider: valid.provider,
        modelId: valid.modelId,
        responseModel: "",
        stopReason,
        firstResultMs,
        durationMs: Math.max(0, Date.now() - startedAt),
      };
    }
    if (stopReason === "cancelled") throw cancelledError();
    if (stopReason === "max_tokens") {
      throw agentError(
        "provider_failed",
        "fx stopped because the answer reached its token limit",
      );
    }
    if (stopReason === "max_turn_requests") {
      throw agentError("provider_failed", "fx stopped after too many turns");
    }
    if (stopReason === "refusal") {
      throw agentError("provider_failed", "fx declined to answer");
    }
    throw agentError("protocol", "fx returned an unsupported stop reason");
  };

  try {
    const initId = sendRequest("initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "Max Reader", version: "0.1.0" },
    });
    const initResult = asRecord(await waitForResponse(initId, true));
    if (initResult === null || initResult.protocolVersion !== 1) {
      throw agentError(
        "protocol",
        "fx answered a protocol version other than version 1",
      );
    }

    const workDir = workdir.path;
    const newSessionId = sendRequest("session/new", {
      cwd: workDir,
      mcpServers: [],
    });
    const newSession = asRecord(await waitForResponse(newSessionId, false));
    if (
      newSession === null ||
      typeof newSession.sessionId !== "string" ||
      newSession.sessionId === ""
    ) {
      throw agentError("protocol", "fx created a session without an id");
    }
    sessionId = newSession.sessionId;
    requireTarget(newSession.configOptions);

    for (const want of [
      { id: "provider", value: valid.provider },
      { id: "model", value: valid.modelId },
    ]) {
      const setId = sendRequest("session/set_config_option", {
        configId: want.id,
        sessionId,
        value: want.value,
      });
      const setResult = asRecord(await waitForResponse(setId, false));
      requireTarget(setResult?.configOptions);
    }
    if (signal?.aborted) throw cancelledError();

    emitSafe(options.sink, {
      kind: "identity",
      provider: valid.provider,
      modelId: valid.modelId,
    });

    promptStartedAt = Date.now();
    const promptId = sendRequest("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: valid.prompt }],
    });

    let cancelSent = false;
    let timedOut = false;
    const sendCancel = (): void => {
      cancelSent = true;
      graceTimers.push(createTimer("grace", cancelGraceMs));
      sendNotification("session/cancel", { sessionId });
    };

    for (;;) {
      if (!cancelSent && signal?.aborted) {
        sendCancel();
      }
      const timers: RaceTimer[] = cancelSent
        ? [...graceTimers]
        : [totalTimer];
      const wait = await waitForLine(queue, cancelSent ? null : signal, timers);
      if (wait.type === "aborted") {
        sendCancel();
        continue;
      }
      if (wait.type === "timer") {
        if (cancelSent) {
          if (recordedFailure !== null) throw recordedFailure;
          if (timedOut) {
            throw agentError("timeout", "fx did not finish in time");
          }
          throw cancelledError();
        }
        timedOut = true;
        sendCancel();
        continue;
      }
      if (wait.type === "exit") {
        if (cancelSent) {
          if (timedOut) {
            throw agentError("timeout", "fx did not finish in time");
          }
          throw cancelledError();
        }
        throw agentError("provider_failed", "fx ended before answering");
      }
      const message = parseFxMessage(wait.line);
      if (message.kind === "notification") {
        handleNotification(message);
        continue;
      }
      if (message.kind === "request") {
        handleAgentRequest(message);
        continue;
      }
      if (message.id !== promptId) {
        throw agentError("protocol", "fx answered an unexpected request");
      }
      if (cancelSent) {
        if (timedOut) {
          throw agentError("timeout", "fx did not finish in time");
        }
        throw cancelledError();
      }
      if (message.error !== undefined) {
        return mapResponseError(message.error);
      }
      if (recordedFailure !== null) throw recordedFailure;
      return finishFromStopReason(message.result);
    }
  } finally {
    firstTimer.clear();
    totalTimer.clear();
    for (const timer of graceTimers) timer.clear();
    try {
      transport.close();
    } catch {
      // Cleanup must not mask the run outcome.
    }
  }
  } finally {
    await workdir.cleanup();
  }
}
