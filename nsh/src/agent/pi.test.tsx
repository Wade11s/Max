import { expect, test } from "nsh/test";
import { fakeTransportFactory, type FakeTransport } from "./fake-transport";
import { runPiTask } from "./pi";
import type { AgentEvent, AgentTaskInput } from "./types";

const PROVIDER = "magpie";
const MODEL = "test-model";
const PROMPT = "Summarize the supplied text.";
const ANSWER = `<final_json>{"claims":[]}</final_json>`;

function taskInput(overrides: Partial<AgentTaskInput> = {}): AgentTaskInput {
  return {
    taskId: "tk_adapter000000000001",
    kind: "summarize",
    agentId: "pi",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    prompt: PROMPT,
    ...overrides,
  };
}

function stateFrame(data: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "response",
    command: "get_state",
    success: true,
    id: "s1",
    data: {
      isStreaming: false,
      isCompacting: false,
      model: { provider: PROVIDER, id: MODEL },
      ...data,
    },
  };
}

function commandsFrame(commands: unknown[] = []): Record<string, unknown> {
  return {
    type: "response",
    command: "get_commands",
    success: true,
    id: "c1",
    data: { commands },
  };
}

function promptFrame(disposition = "started"): Record<string, unknown> {
  return {
    type: "response",
    command: "prompt",
    success: true,
    id: "p1",
    data: { disposition },
  };
}

function deltaFrame(delta: string): Record<string, unknown> {
  return {
    type: "message_update",
    assistantMessageEvent: { type: "text_delta", delta },
  };
}

function assistantEnd(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: "message_end",
    message: {
      role: "assistant",
      content: [{ type: "text", text: ANSWER }],
      provider: PROVIDER,
      model: MODEL,
      responseModel: "resp-1",
      stopReason: "stop",
      ...overrides,
    },
  };
}

function startPi(
  overrides: Partial<AgentTaskInput> = {},
  options: { signal?: AbortSignal; binary?: string; agentDir?: string } = {},
) {
  const fake = fakeTransportFactory();
  const events: AgentEvent[] = [];
  const promise = runPiTask(taskInput(overrides), {
    transportFactory: fake.factory,
    sink: (event) => events.push(event),
    signal: options.signal,
    binary: options.binary ?? "pi",
    agentDir: options.agentDir,
  });
  return { fake, events, promise, transport: fake.transport() };
}

function pushHandshake(transport: FakeTransport): void {
  transport.push(stateFrame());
  transport.push(commandsFrame());
  transport.push(promptFrame());
}

async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

test("pi settles on agent_settled after get_state, get_commands, and prompt in order", async () => {
  const { events, promise, transport } = startPi();

  expect(transport.request.command).toBe("pi");
  expect(transport.request.args).toEqual([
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
    "--model",
    "magpie/test-model",
  ]);
  expect(transport.writtenJson().map((row) => row.type)).toEqual(["get_state"]);

  pushHandshake(transport);
  transport.push({ type: "agent_start" });
  transport.push(deltaFrame("<final_"));
  transport.push(deltaFrame(`json>{"claims":[]}`));
  transport.push(deltaFrame("</final_json>"));
  transport.push(assistantEnd());
  transport.push({ type: "turn_end" });
  transport.push({ type: "agent_end", willRetry: false });
  transport.push({ type: "agent_settled" });

  const result = await promise;
  expect(transport.writtenJson()).toEqual([
    { id: "state-1", type: "get_state" },
    { id: "commands-1", type: "get_commands" },
    { id: "prompt-1", type: "prompt", message: PROMPT },
  ]);
  expect(result).toMatchObject({
    text: ANSWER,
    provider: PROVIDER,
    modelId: MODEL,
    responseModel: "resp-1",
    stopReason: "stop",
  });
  expect(result.firstResultMs).toBeGreaterThanOrEqual(0);
  expect(result.durationMs).toBeGreaterThanOrEqual(0);
  expect(events.map((event) => event.kind)).toEqual([
    "identity",
    "first_text",
    "text_delta",
    "text_delta",
    "text_delta",
  ]);
  expect(events[0]).toEqual({ kind: "identity", provider: PROVIDER, modelId: MODEL });
  expect(events[1]).toMatchObject({ kind: "first_text", text: "<final_" });
  const deltas = events
    .filter((event) => event.kind === "text_delta")
    .map((event) => (event.kind === "text_delta" ? event.text : ""))
    .join("");
  expect(deltas).toBe(result.text);
  expect(transport.closed).toBe(true);
});

test("pi fails closed when get_state names another model and never prompts", async () => {
  const { events, promise, transport } = startPi();
  transport.push(stateFrame({ model: { provider: PROVIDER, id: "other-model" } }));
  await expect(promise).rejects.toMatchObject({ code: "model_mismatch" });
  expect(transport.writtenJson().map((row) => row.type)).toEqual(["get_state"]);
  expect(events).toEqual([]);
});

test("pi fails closed on a session file, a busy startup, and out-of-order responses", async () => {
  const cases: [string, Record<string, unknown>][ ] = [
    ["session file", stateFrame({ sessionFile: "/tmp/session.jsonl" })],
    ["busy", stateFrame({ isStreaming: true })],
    ["compacting", stateFrame({ isCompacting: true })],
  ];
  for (const [name, frame] of cases) {
    const { promise, transport } = startPi();
    transport.push(frame);
    await expect(promise).rejects.toMatchObject({ code: "protocol" });
    expect(name.length).toBeGreaterThan(0);
  }

  const early = startPi();
  early.transport.push(commandsFrame());
  await expect(early.promise).rejects.toMatchObject({ code: "protocol" });

  const repeated = startPi();
  repeated.transport.push(stateFrame());
  repeated.transport.push(stateFrame());
  await expect(repeated.promise).rejects.toMatchObject({ code: "protocol" });
});

test("pi fails closed on malformed frames, missing success, and a queued prompt", async () => {
  const malformed = startPi();
  malformed.transport.push("this is not json");
  await expect(malformed.promise).rejects.toMatchObject({ code: "protocol" });

  const missingSuccess = startPi();
  const frame = stateFrame();
  delete frame.success;
  missingSuccess.transport.push(frame);
  await expect(missingSuccess.promise).rejects.toMatchObject({ code: "protocol" });

  const rejected = startPi();
  rejected.transport.push({ ...stateFrame(), success: false });
  await expect(rejected.promise).rejects.toMatchObject({ code: "protocol" });

  const queued = startPi();
  queued.transport.push(stateFrame());
  queued.transport.push(commandsFrame());
  queued.transport.push(promptFrame("queued"));
  await expect(queued.promise).rejects.toMatchObject({
    code: "unsupported_disposition",
  });

  const loaded = startPi();
  loaded.transport.push(stateFrame());
  loaded.transport.push(commandsFrame([{ name: "skill" }]));
  await expect(loaded.promise).rejects.toMatchObject({ code: "protocol" });
});

test("pi fails closed when the assistant answers as another model or uses tools", async () => {
  const wrongModel = startPi();
  pushHandshake(wrongModel.transport);
  wrongModel.transport.push(assistantEnd({ model: "other-model" }));
  await expect(wrongModel.promise).rejects.toMatchObject({
    code: "model_mismatch",
  });

  const toolEvent = startPi();
  pushHandshake(toolEvent.transport);
  toolEvent.transport.push({
    type: "tool_execution_start",
    toolCallId: "c1",
    toolName: "bash",
  });
  await expect(toolEvent.promise).rejects.toMatchObject({ code: "protocol" });

  const unknown = startPi();
  pushHandshake(unknown.transport);
  unknown.transport.push({ type: "something_new" });
  await expect(unknown.promise).rejects.toMatchObject({ code: "protocol" });
});

test("pi cancellation sends abort once and waits for settlement", async () => {
  const fake = fakeTransportFactory();
  const controller = new AbortController();
  const promise = runPiTask(taskInput(), {
    transportFactory: fake.factory,
    binary: "pi",
    signal: controller.signal,
    sink: (event) => {
      if (event.kind === "first_text") controller.abort();
    },
  });
  const transport = fake.transport();
  pushHandshake(transport);
  transport.push({ type: "agent_start" });
  transport.push(deltaFrame("partial"));
  await tick();

  const written = transport.writtenJson();
  expect(written.map((row) => row.type)).toEqual([
    "get_state",
    "get_commands",
    "prompt",
    "abort",
  ]);
  transport.push({ type: "response", command: "abort", success: true, id: "req-4" });
  transport.push(assistantEnd({ stopReason: "aborted", content: [] }));
  transport.push({ type: "agent_settled", aborted: true });
  await expect(promise).rejects.toMatchObject({ code: "cancelled" });
  expect(transport.writtenJson().filter((row) => row.type === "abort")).toHaveLength(1);
});

test("pi aborting before the prompt cancels without an abort command", async () => {
  const fake = fakeTransportFactory();
  const controller = new AbortController();
  const promise = runPiTask(taskInput(), {
    transportFactory: fake.factory,
    binary: "pi",
    signal: controller.signal,
  });
  const transport = fake.transport();
  transport.push(stateFrame());
  await tick();
  controller.abort();
  await expect(promise).rejects.toMatchObject({ code: "cancelled" });
  expect(transport.writtenJson().map((row) => row.type)).toEqual([
    "get_state",
    "get_commands",
  ]);
});

test("pi an already aborted signal cancels before any spawn", async () => {
  const fake = fakeTransportFactory();
  await expect(
    runPiTask(taskInput(), {
      transportFactory: fake.factory,
      signal: AbortSignal.abort(),
    }),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(fake.transports).toHaveLength(0);
});

test("pi a process that ends before settling is an error", async () => {
  const early = startPi();
  early.transport.exit(1);
  await expect(early.promise).rejects.toMatchObject({ code: "no_settlement" });

  const midStream = startPi();
  pushHandshake(midStream.transport);
  midStream.transport.push(deltaFrame("partial"));
  midStream.transport.exit(0);
  await expect(midStream.promise).rejects.toMatchObject({ code: "no_settlement" });
});

test("pi settlement without a valid stop answer fails closed", async () => {
  const noAssistant = startPi();
  pushHandshake(noAssistant.transport);
  noAssistant.transport.push({ type: "agent_settled" });
  await expect(noAssistant.promise).rejects.toMatchObject({ code: "no_settlement" });

  const aborted = startPi();
  pushHandshake(aborted.transport);
  aborted.transport.push(assistantEnd());
  aborted.transport.push({ type: "agent_settled", aborted: true });
  await expect(aborted.promise).rejects.toMatchObject({ code: "cancelled" });

  const length = startPi();
  pushHandshake(length.transport);
  length.transport.push(assistantEnd({ stopReason: "length" }));
  length.transport.push({ type: "agent_settled" });
  await expect(length.promise).rejects.toMatchObject({ code: "provider_failed" });

  const empty = startPi();
  pushHandshake(empty.transport);
  empty.transport.push(assistantEnd({ content: [] }));
  empty.transport.push({ type: "agent_settled" });
  await expect(empty.promise).rejects.toMatchObject({ code: "invalid_output" });
});

test("pi accepts assistant content carried as one string", async () => {
  const { promise, transport } = startPi();
  pushHandshake(transport);
  transport.push(assistantEnd({ content: ANSWER }));
  transport.push({ type: "agent_settled" });
  const result = await promise;
  expect(result.text).toBe(ANSWER);
});

test("pi the first response deadline fires before any response", async () => {
  const { promise } = startPi({ firstResponseTimeoutMs: 20, timeoutMs: 1000 });
  await expect(promise).rejects.toMatchObject({ code: "first_response_timeout" });
});

test("pi spawn failure and invalid input carry no prompt content", async () => {
  await expect(
    runPiTask(taskInput(), {
      transportFactory: () => {
        throw new Error(`boom ${PROMPT}`);
      },
    }),
  ).rejects.toMatchObject({ code: "spawn_failed" });

  const fake = fakeTransportFactory();
  await expect(
    runPiTask(taskInput({ prompt: "  " }), { transportFactory: fake.factory }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    runPiTask(taskInput({ agentId: "fx" }), { transportFactory: fake.factory }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(fake.transports).toHaveLength(0);
});

test("passes the agent directory to the child environment when provided", async () => {
  const { fake, transport, promise } = startPi({}, { agentDir: "/tmp/agent-dir" });
  pushHandshake(transport);
  transport.push(deltaFrame("hello"));
  transport.push(assistantEnd());
  transport.push({ type: "agent_settled" });
  await promise;
  expect(transport.request.env).toEqual({ PI_CODING_AGENT_DIR: "/tmp/agent-dir" });
  expect(fake.transports.length).toBe(1);
});
