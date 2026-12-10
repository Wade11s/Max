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
} from "./protocol";
import { spawnTransportFactory } from "./spawn-transport";
import {
  agentError,
  cancelledError,
  PI_BINARY,
  piSpawnArgs,
  type AgentRunOptions,
  type AgentRunResult,
  type AgentTaskInput,
} from "./types";

type AssistantState = {
  provider: string;
  model: string;
  responseModel: string;
  stopReason: string;
  text: string;
};

type ContentBlockData = { type: string; text: string };

const IGNORED_EVENTS = new Set([
  "agent_start",
  "turn_start",
  "queue_update",
  "auto_retry_start",
  "entry_appended",
  "message_start",
  "turn_end",
  "agent_end",
]);

const IGNORED_MESSAGE_EVENTS = new Set([
  "thinking_start",
  "thinking_delta",
  "thinking_end",
  "text_start",
  "text_end",
]);

const TOOL_EVENTS = new Set([
  "tool_execution_start",
  "tool_execution_update",
  "tool_execution_end",
]);

const UNSUPPORTED_EVENTS = new Set([
  "compaction_start",
  "compaction_end",
  "session_info_changed",
  "thinking_level_changed",
  "extension_error",
  "extension_ui_request",
  "bash_execution_update",
]);

function parseBlocks(content: unknown): ContentBlockData[] {
  if (content === undefined || content === null) return [];
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) {
    throw agentError("protocol", "a message is not readable");
  }
  const blocks: ContentBlockData[] = [];
  for (const entry of content) {
    const block = asRecord(entry);
    if (block === null) {
      throw agentError("protocol", "a message is not readable");
    }
    if (block.text !== undefined && typeof block.text !== "string") {
      throw agentError("protocol", "a message is not readable");
    }
    blocks.push({
      type: typeof block.type === "string" ? block.type : "",
      text: typeof block.text === "string" ? block.text : "",
    });
  }
  return blocks;
}

export async function runPiTask(
  input: AgentTaskInput,
  options: AgentRunOptions = {},
): Promise<AgentRunResult> {
  const valid = validateTaskInput(input, "pi");
  const binary = validateBinary(options.binary, PI_BINARY);
  const cancelGraceMs = validateCancelGrace(options);
  const signal = options.signal ?? null;
  if (signal?.aborted) throw cancelledError();

  const factory = options.transportFactory ?? spawnTransportFactory;
  const transport = spawnTransport(factory, {
    command: binary,
    args: piSpawnArgs(valid.provider, valid.modelId),
    env: {
      ...(options.agentDir ? { PI_CODING_AGENT_DIR: options.agentDir } : {}),
      ...(options.homeDir ? { HOME: options.homeDir } : {}),
    },
    cwd: options.cwd ?? null,
  });
  const queue = new LineQueue();
  transport.onLine((line) => queue.push(line));
  transport.onExit((exit) => queue.setExit(exit));

  const startedAt = Date.now();
  const firstTimer = createTimer("first", valid.firstMs);
  const totalTimer = createTimer("total", valid.totalMs);

  let firstActive = true;
  let gotState = false;
  let gotCommands = false;
  let promptSent = false;
  let promptAcked = false;
  let settled = false;
  let abortSent = false;
  let commandSeq = 0;
  let promptedAt = startedAt;
  let deltaSeen = false;
  let firstResultMs = 0;
  let assistant: AssistantState | null = null;

  const send = (command: Record<string, unknown>): void => {
    commandSeq += 1;
    const payload =
      "id" in command ? command : { id: `req-${commandSeq}`, ...command };
    let line: string;
    try {
      line = JSON.stringify(payload);
    } catch {
      throw agentError("protocol", "cannot encode a command");
    }
    try {
      transport.writeLine(line);
    } catch {
      throw agentError("protocol", "cannot write to the agent process");
    }
  };

  const abortFlow = async (): Promise<never> => {
    firstTimer.clear();
    totalTimer.clear();
    if (!promptSent || settled) throw cancelledError();
    if (!abortSent) {
      abortSent = true;
      send({ type: "abort" });
    }
    const grace = createTimer("grace", cancelGraceMs);
    try {
      for (;;) {
        const wait = await waitForLine(queue, null, [grace]);
        if (wait.type === "timer") {
          throw agentError("timeout", "the agent did not settle after abort");
        }
        if (wait.type === "exit") {
          throw agentError(
            "no_settlement",
            "the agent process ended before settling",
          );
        }
        if (wait.type !== "line") continue;
        const record = parseJsonRecord(
          wait.line,
          "the agent wrote a record that is not JSON",
        );
        if (record.type === "agent_settled") {
          settled = true;
          throw cancelledError();
        }
        if (record.type === "response" && record.command === "abort") {
          continue;
        }
      }
    } finally {
      grace.clear();
    }
  };

  const acceptAssistant = (message: Record<string, unknown>): void => {
    const blocks = parseBlocks(message.content);
    for (const block of blocks) {
      if (block.type === "text" || block.type === "thinking") continue;
      if (block.type === "toolCall" || block.type === "tool_call") {
        throw agentError("protocol", "the agent returned a tool call");
      }
      throw agentError("protocol", "the agent returned an unsupported content block");
    }
    if (typeof message.provider !== "string" || message.provider === "") {
      throw agentError(
        "model_mismatch",
        "the assistant message does not name its provider and model",
      );
    }
    if (typeof message.model !== "string" || message.model === "") {
      throw agentError(
        "model_mismatch",
        "the assistant message does not name its provider and model",
      );
    }
    if (message.provider !== valid.provider || message.model !== valid.modelId) {
      throw agentError(
        "model_mismatch",
        "the assistant answered with another model",
      );
    }
    let text = "";
    for (const block of blocks) {
      if (block.type === "text") text += block.text;
    }
    assistant = {
      provider: message.provider,
      model: message.model,
      responseModel:
        typeof message.responseModel === "string" ? message.responseModel : "",
      stopReason:
        typeof message.stopReason === "string" ? message.stopReason : "",
      text,
    };
  };

  const finish = (record: Record<string, unknown>): AgentRunResult => {
    if (abortSent) throw cancelledError();
    if (record.aborted === true) throw cancelledError();
    if (assistant === null) {
      throw agentError(
        "no_settlement",
        "the agent settled without an assistant message",
      );
    }
    if (assistant.stopReason === "aborted") throw cancelledError();
    if (assistant.stopReason !== "stop") {
      throw agentError("provider_failed", "the model stopped before finishing");
    }
    if (assistant.text === "") {
      throw agentError("invalid_output", "the assistant message has no text");
    }
    settled = true;
    return {
      text: assistant.text,
      provider: assistant.provider,
      modelId: assistant.model,
      responseModel: assistant.responseModel,
      stopReason: assistant.stopReason,
      firstResultMs,
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  };

  const handleResponse = (record: Record<string, unknown>): void => {
    if (typeof record.success !== "boolean") {
      throw agentError("protocol", "a command response has no success flag");
    }
    if (!record.success) {
      throw agentError("protocol", "the agent rejected a command");
    }
    switch (record.command) {
      case "get_state": {
        if (gotState || promptSent) {
          throw agentError("protocol", "the agent answered get_state out of order");
        }
        gotState = true;
        const state = asRecord(record.data);
        if (state === null) {
          throw agentError("protocol", "get_state returned no readable state");
        }
        if (
          "sessionFile" in state &&
          state.sessionFile !== null &&
          state.sessionFile !== undefined
        ) {
          throw agentError(
            "protocol",
            "the agent opened a session despite no-session",
          );
        }
        if (state.isStreaming === true || state.isCompacting === true) {
          throw agentError("protocol", "the agent was busy at startup");
        }
        const model = asRecord(state.model);
        if (model === null) {
          throw agentError("model_mismatch", "the agent reported no selected model");
        }
        if (model.provider !== valid.provider || model.id !== valid.modelId) {
          throw agentError(
            "model_mismatch",
            "the agent selected another model",
          );
        }
        emitSafe(options.sink, {
          kind: "identity",
          provider: valid.provider,
          modelId: valid.modelId,
        });
        send({ id: "commands-1", type: "get_commands" });
        return;
      }
      case "get_commands": {
        if (!gotState || gotCommands || promptSent) {
          throw agentError(
            "protocol",
            "the agent answered get_commands out of order",
          );
        }
        gotCommands = true;
        const data = asRecord(record.data);
        if (data === null || !Array.isArray(data.commands)) {
          throw agentError("protocol", "get_commands returned no readable list");
        }
        if (data.commands.length !== 0) {
          throw agentError(
            "protocol",
            "the agent loaded commands while no extensions were allowed",
          );
        }
        promptedAt = Date.now();
        promptSent = true;
        send({ id: "prompt-1", type: "prompt", message: valid.prompt });
        return;
      }
      case "prompt": {
        if (promptAcked) {
          throw agentError("protocol", "the agent accepted the prompt twice");
        }
        if (!gotCommands || !promptSent) {
          throw agentError("protocol", "the agent answered prompt out of order");
        }
        const data = asRecord(record.data);
        if (data === null || data.disposition !== "started") {
          throw agentError(
            "unsupported_disposition",
            "the agent did not start the prompt",
          );
        }
        promptAcked = true;
        return;
      }
      case "abort":
        return;
      default:
        throw agentError("protocol", "the agent sent an unexpected response");
    }
  };

  const handleEvent = (record: Record<string, unknown>): AgentRunResult | null => {
    const type = typeof record.type === "string" ? record.type : "";
    if (IGNORED_EVENTS.has(type)) return null;
    if (type === "auto_retry_end") {
      if (record.success === false) {
        throw agentError(
          "provider_failed",
          "the provider failed and the automatic retry gave up",
        );
      }
      return null;
    }
    if (type === "message_update") {
      const event = asRecord(record.assistantMessageEvent);
      if (event === null) {
        throw agentError("protocol", "a message update has no assistant event");
      }
      if (event.type === "text_delta") {
        if (typeof event.delta !== "string") {
          throw agentError("protocol", "a text delta is not readable");
        }
        if (!deltaSeen) {
          deltaSeen = true;
          firstResultMs = Math.max(0, Date.now() - promptedAt);
          emitSafe(options.sink, {
            kind: "first_text",
            text: event.delta,
            elapsedMs: firstResultMs,
          });
        }
        emitSafe(options.sink, { kind: "text_delta", text: event.delta });
        return null;
      }
      if (typeof event.type === "string" && IGNORED_MESSAGE_EVENTS.has(event.type)) {
        return null;
      }
      throw agentError(
        "protocol",
        "the agent streamed an unsupported content event",
      );
    }
    if (type === "message_end") {
      const message = asRecord(record.message);
      if (message === null) {
        throw agentError("protocol", "a message is not readable");
      }
      if (message.role === "assistant") {
        acceptAssistant(message);
      }
      return null;
    }
    if (type === "agent_settled") {
      return finish(record);
    }
    if (TOOL_EVENTS.has(type)) {
      throw agentError("protocol", "the agent tried to use a tool");
    }
    if (UNSUPPORTED_EVENTS.has(type)) {
      throw agentError("protocol", "the agent emitted an unsupported lifecycle event");
    }
    throw agentError("protocol", "the agent emitted an unknown event");
  };

  try {
    send({ id: "state-1", type: "get_state" });
    for (;;) {
      if (signal?.aborted) return await abortFlow();
      const wait = await waitForLine(
        queue,
        signal,
        firstActive ? [firstTimer, totalTimer] : [totalTimer],
      );
      if (wait.type === "aborted") return await abortFlow();
      if (wait.type === "timer" && wait.id === "first") {
        throw agentError(
          "first_response_timeout",
          "the agent did not answer its first command in time",
        );
      }
      if (wait.type === "timer") {
        throw agentError("timeout", "the task exceeded its time limit");
      }
      if (wait.type === "exit") {
        throw agentError(
          "no_settlement",
          "the agent process ended before settling",
        );
      }
      const record = parseJsonRecord(
        wait.line,
        "the agent wrote a record that is not JSON",
      );
      if (signal?.aborted) {
        if (record.type === "agent_settled") throw cancelledError();
        return await abortFlow();
      }
      if (record.type === "response" && firstActive) {
        firstActive = false;
        firstTimer.clear();
      }
      if (record.type === "response") {
        handleResponse(record);
        continue;
      }
      const result = handleEvent(record);
      if (result !== null) return result;
    }
  } finally {
    firstTimer.clear();
    totalTimer.clear();
    try {
      transport.close();
    } catch {
      // Cleanup must not mask the run outcome.
    }
  }
}
