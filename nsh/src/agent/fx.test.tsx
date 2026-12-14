import { expect, test } from "nsh/test";
import { exists, mkdir, writeFile } from "fs/promises";
import { fakeTransportFactory, type FakeTransport } from "./fake-transport";
import { runFxTask } from "./fx";
import type { AgentEvent, AgentTaskInput } from "./types";

const PROVIDER = "magpie";
const MODEL = "test-model";
const PROMPT = "Summarize the supplied text.";
const WORK_DIR = "/tmp/max-fx-attempt";

function taskInput(overrides: Partial<AgentTaskInput> = {}): AgentTaskInput {
  return {
    taskId: "tk_adapter000000000002",
    kind: "summarize",
    agentId: "fx",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    prompt: PROMPT,
    ...overrides,
  };
}

function resultFrame(id: number, result: Record<string, unknown>): Record<string, unknown> {
  return { jsonrpc: "2.0", id, result };
}

function errorFrame(id: number, code: number): Record<string, unknown> {
  return { jsonrpc: "2.0", id, error: { code, message: "provider detail stays out" } };
}

function selectOption(id: string, value: string): Record<string, unknown> {
  return {
    type: "select",
    id,
    name: id,
    currentValue: value,
    options: [{ value, name: value }],
  };
}

function targetOptions(provider = PROVIDER, model = MODEL): Record<string, unknown>[] {
  return [selectOption("provider", provider), selectOption("model", model)];
}

function updateFrame(update: Record<string, unknown>): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    method: "session/update",
    params: { sessionId: "sess-1", update },
  };
}

function textChunk(text: string): Record<string, unknown> {
  return updateFrame({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text },
  });
}

function pushHandshake(
  transport: FakeTransport,
  settings: { provider?: string; model?: string; setModel?: string } = {},
): void {
  transport.push(resultFrame(1, { protocolVersion: 1 }));
  transport.push(
    resultFrame(2, {
      sessionId: "sess-1",
      configOptions: targetOptions(settings.provider, settings.model),
    }),
  );
  transport.push(
    resultFrame(3, { configOptions: targetOptions(settings.provider, settings.model) }),
  );
  transport.push(
    resultFrame(4, {
      configOptions: targetOptions(settings.provider, settings.setModel ?? settings.model),
    }),
  );
}

function startFx(
  overrides: Partial<AgentTaskInput> = {},
  options: { signal?: AbortSignal; cancelGraceMs?: number } = {},
) {
  const fake = fakeTransportFactory();
  const events: AgentEvent[] = [];
  const promise = runFxTask(taskInput(overrides), {
    transportFactory: fake.factory,
    sink: (event) => events.push(event),
    signal: options.signal,
    binary: "fx",
    cwd: WORK_DIR,
    cancelGraceMs: options.cancelGraceMs,
  });
  return { fake, events, promise, transport: fake.transport() };
}

async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

test("fx speaks ACP v1 with no client capability and settles on end_turn", async () => {
  const { events, promise, transport } = startFx();

  expect(transport.request.command).toBe("fx");
  expect(transport.request.args).toEqual(["acp", "--permission-mode", "ask"]);
  expect(transport.request.env).toEqual({ FX_PROVIDER: PROVIDER, FX_MODEL: MODEL });
  expect(transport.request.cwd).toBe(WORK_DIR);
  expect(transport.writtenJson()).toEqual([
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: "Max Reader", version: "0.1.0" },
      },
    },
  ]);

  pushHandshake(transport);
  transport.push(textChunk("preamble\n"));
  transport.push(textChunk(`<final_json>{"claims":[]}`));
  transport.push(textChunk("</final_json>"));
  transport.push(
    updateFrame({
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "hidden reasoning" },
    }),
  );
  transport.push(resultFrame(5, { stopReason: "end_turn" }));

  const result = await promise;
  const written = transport.writtenJson();
  expect(written.map((row) => row.method)).toEqual([
    "initialize",
    "session/new",
    "session/set_config_option",
    "session/set_config_option",
    "session/prompt",
  ]);
  expect(written[1]?.params).toEqual({ cwd: WORK_DIR, mcpServers: [] });
  expect(written[2]?.params).toEqual({
    configId: "provider",
    sessionId: "sess-1",
    value: PROVIDER,
  });
  expect(written[3]?.params).toEqual({
    configId: "model",
    sessionId: "sess-1",
    value: MODEL,
  });
  expect(written[4]?.params).toEqual({
    sessionId: "sess-1",
    prompt: [{ type: "text", text: PROMPT }],
  });
  expect(result).toMatchObject({
    text: `preamble\n<final_json>{"claims":[]}</final_json>`,
    provider: PROVIDER,
    modelId: MODEL,
    responseModel: "",
    stopReason: "end_turn",
  });
  expect(events.map((event) => event.kind)).toEqual([
    "identity",
    "text_delta",
    "first_text",
    "text_delta",
    "text_delta",
  ]);
  expect(events[0]).toEqual({ kind: "identity", provider: PROVIDER, modelId: MODEL });
  expect(events[2]).toMatchObject({ kind: "first_text", text: `<final_json>{"claims":[]}` });
  expect(transport.closed).toBe(true);
});

test("fx fails closed on a wrong protocol version and wrong models before prompting", async () => {
  const version = startFx();
  version.transport.push(resultFrame(1, { protocolVersion: 2 }));
  await expect(version.promise).rejects.toMatchObject({ code: "protocol" });

  const newModel = startFx();
  pushHandshake(newModel.transport, { model: "other-model" });
  await expect(newModel.promise).rejects.toMatchObject({ code: "model_mismatch" });
  expect(newModel.transport.writtenJson().map((row) => row.method)).not.toContain(
    "session/prompt",
  );

  const setModel = startFx();
  pushHandshake(setModel.transport, { setModel: "other-model" });
  await expect(setModel.promise).rejects.toMatchObject({ code: "model_mismatch" });
  expect(setModel.transport.writtenJson().map((row) => row.method)).not.toContain(
    "session/prompt",
  );

  const noProvider = startFx();
  noProvider.transport.push(resultFrame(1, { protocolVersion: 1 }));
  noProvider.transport.push(
    resultFrame(2, { sessionId: "sess-1", configOptions: [selectOption("model", MODEL)] }),
  );
  await expect(noProvider.promise).rejects.toMatchObject({ code: "model_mismatch" });
});

test("fx never auto-approves a permission request and fails the task", async () => {
  const { promise, transport } = startFx();
  pushHandshake(transport);
  transport.push({
    jsonrpc: "2.0",
    id: 99,
    method: "session/request_permission",
    params: {
      sessionId: "sess-1",
      toolCall: { toolCallId: "call-1" },
      options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
    },
  });
  transport.push(textChunk(`<final_json>{"claims":[]}</final_json>`));
  transport.push(resultFrame(5, { stopReason: "end_turn" }));
  await expect(promise).rejects.toMatchObject({ code: "protocol" });

  const permissionReply = transport
    .writtenJson()
    .find((row) => row.id === 99);
  expect(permissionReply).toEqual({
    jsonrpc: "2.0",
    id: 99,
    result: { outcome: { outcome: "cancelled" } },
  });
});

test("fx fails closed on tool updates, non-text chunks, malformed frames, and early exit", async () => {
  const tool = startFx();
  pushHandshake(tool.transport);
  tool.transport.push(
    updateFrame({ sessionUpdate: "tool_call", toolCallId: "call-1", title: "run" }),
  );
  tool.transport.push(textChunk("answer"));
  tool.transport.push(resultFrame(5, { stopReason: "end_turn" }));
  await expect(tool.promise).rejects.toMatchObject({ code: "protocol" });

  const nonText = startFx();
  pushHandshake(nonText.transport);
  nonText.transport.push(
    updateFrame({
      sessionUpdate: "agent_message_chunk",
      content: { type: "image", data: "AAAA" },
    }),
  );
  nonText.transport.push(resultFrame(5, { stopReason: "end_turn" }));
  await expect(nonText.promise).rejects.toMatchObject({ code: "protocol" });

  const malformed = startFx();
  malformed.transport.push("not json");
  await expect(malformed.promise).rejects.toMatchObject({ code: "protocol" });

  const exited = startFx();
  exited.transport.exit(1);
  await expect(exited.promise).rejects.toMatchObject({ code: "provider_failed" });

  const midPrompt = startFx();
  pushHandshake(midPrompt.transport);
  midPrompt.transport.push(textChunk("partial"));
  midPrompt.transport.exit(0);
  await expect(midPrompt.promise).rejects.toMatchObject({ code: "provider_failed" });
});

test("fx cancellation sends session/cancel once and waits for the prompt response", async () => {
  const fake = fakeTransportFactory();
  const controller = new AbortController();
  const promise = runFxTask(taskInput(), {
    transportFactory: fake.factory,
    binary: "fx",
    cwd: WORK_DIR,
    signal: controller.signal,
    sink: (event) => {
      if (event.kind === "first_text") controller.abort();
    },
  });
  const transport = fake.transport();
  pushHandshake(transport);
  transport.push(textChunk(`<final_json>{"claims":[]}`));
  await tick();

  const cancels = transport
    .writtenJson()
    .filter((row) => row.method === "session/cancel");
  expect(cancels).toEqual([
    { jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "sess-1" } },
  ]);
  transport.push(resultFrame(5, { stopReason: "cancelled" }));
  await expect(promise).rejects.toMatchObject({ code: "cancelled" });
});

test("fx cancellation grace expiry and prompt timeout fail closed", async () => {
  const fake = fakeTransportFactory();
  const controller = new AbortController();
  const cancelled = runFxTask(taskInput(), {
    transportFactory: fake.factory,
    binary: "fx",
    cwd: WORK_DIR,
    signal: controller.signal,
    cancelGraceMs: 30,
    sink: (event) => {
      if (event.kind === "first_text") controller.abort();
    },
  });
  const cancelledTransport = fake.transport();
  pushHandshake(cancelledTransport);
  cancelledTransport.push(textChunk(`<final_json>{"claims":[]}`));
  await expect(cancelled).rejects.toMatchObject({ code: "cancelled" });

  const timed = startFx(
    { firstResponseTimeoutMs: 20, timeoutMs: 60 },
    { cancelGraceMs: 30 },
  );
  pushHandshake(timed.transport);
  timed.transport.push(textChunk("partial"));
  await expect(timed.promise).rejects.toMatchObject({ code: "timeout" });
  expect(
    timed.transport.writtenJson().filter((row) => row.method === "session/cancel"),
  ).toHaveLength(1);
});

test("fx stop reasons are terminal and auth errors never authenticate", async () => {
  const cases: [string, string][] = [
    ["max_tokens", "provider_failed"],
    ["max_turn_requests", "provider_failed"],
    ["refusal", "provider_failed"],
    ["cancelled", "cancelled"],
    ["something_new", "protocol"],
  ];
  for (const [stopReason, code] of cases) {
    const run = startFx();
    pushHandshake(run.transport);
    run.transport.push(textChunk("answer"));
    run.transport.push(resultFrame(5, { stopReason }));
    await expect(run.promise).rejects.toMatchObject({ code });
  }

  const empty = startFx();
  pushHandshake(empty.transport);
  empty.transport.push(resultFrame(5, { stopReason: "end_turn" }));
  await expect(empty.promise).rejects.toMatchObject({ code: "invalid_output" });

  const auth = startFx();
  auth.transport.push(resultFrame(1, { protocolVersion: 1 }));
  auth.transport.push(errorFrame(2, -32000));
  await expect(auth.promise).rejects.toMatchObject({ code: "auth_required" });
  expect(auth.transport.writtenJson().map((row) => row.method)).not.toContain(
    "authenticate",
  );
});

test("fx the initialize deadline is the first response deadline", async () => {
  const { promise } = startFx({ firstResponseTimeoutMs: 20, timeoutMs: 1000 });
  await expect(promise).rejects.toMatchObject({ code: "first_response_timeout" });
});

test("fx aborting during initialize cancels without a cancel notification", async () => {
  const fake = fakeTransportFactory();
  const controller = new AbortController();
  const promise = runFxTask(taskInput(), {
    transportFactory: fake.factory,
    binary: "fx",
    cwd: WORK_DIR,
    signal: controller.signal,
  });
  const live = fake.transport();
  controller.abort();
  await expect(promise).rejects.toMatchObject({ code: "cancelled" });
  expect(live.writtenJson().map((row) => row.method)).toEqual(["initialize"]);
});

test("fx invalid input never spawns", async () => {
  const fake = fakeTransportFactory();
  await expect(
    runFxTask(taskInput({ agentId: "pi" }), { transportFactory: fake.factory }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    runFxTask(taskInput({ modelId: "" }), { transportFactory: fake.factory }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(fake.transports).toHaveLength(0);
});

test("uses an absolute data directory when no cwd is supplied", async () => {
  const fake = fakeTransportFactory();
  const promise = runFxTask(taskInput(), {
    transportFactory: fake.factory,
    binary: "fx",
  });
  for (let index = 0; index < 20 && fake.transports.length === 0; index += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
  }
  const transport = fake.transport();
  transport.push({ jsonrpc: "2.0", id: 1, result: { protocolVersion: 1 } });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const sessionWrite = transport.writtenJson()[1];
  const cwd = (sessionWrite?.params as { cwd?: string } | undefined)?.cwd ?? "";
  expect(cwd.startsWith("/")).toBe(true);
  expect(transport.request.cwd).toBe(cwd);
  transport.exit(0);
  await expect(promise).rejects.toMatchObject({ code: "provider_failed" });
  expect(cwd).toContain("/agent-attempts/tk_adapter000000000002");
  expect(await exists(cwd)).toBe(false);
});

test("passes provider, model, agent dir and home through the child environment", async () => {
  const fake = fakeTransportFactory();
  const promise = runFxTask(taskInput(), {
    transportFactory: fake.factory,
    binary: "fx",
    agentDir: "/tmp/agent-dir",
    homeDir: "/Users/tester",
    cwd: WORK_DIR,
  });
  const transport = fake.transport();
  expect(transport.request.env).toEqual({
    FX_PROVIDER: PROVIDER,
    FX_MODEL: MODEL,
    PI_CODING_AGENT_DIR: "/tmp/agent-dir",
    HOME: "/Users/tester",
  });
  transport.exit(0);
  await expect(promise).rejects.toMatchObject({ code: "provider_failed" });
});

test("rejects a relative explicit working directory before spawning", async () => {
  const fake = fakeTransportFactory();
  await expect(runFxTask(taskInput(), {
    transportFactory: fake.factory,
    binary: "fx",
    cwd: ".",
  })).rejects.toMatchObject({ code: "invalid" });
  expect(fake.transports).toHaveLength(0);
});

test("rejects malformed task ids without touching the library", async () => {
  const root = process.env.MAX_READER_DATA_DIR;
  if (!root) throw new Error("isolated data dir required");
  const marker = `${root}/fx-marker.txt`;
  await writeFile(marker, "keep");
  const fake = fakeTransportFactory();
  await expect(runFxTask(taskInput({ taskId: ".." }), {
    transportFactory: fake.factory,
    binary: "fx",
  })).rejects.toMatchObject({ code: "invalid" });
  expect(fake.transports).toHaveLength(0);
  expect(await exists(marker)).toBe(true);
  expect(await exists(`${root}/current.json`)).toBe(false);
});

test("an existing attempt directory is preserved when creation fails", async () => {
  const root = process.env.MAX_READER_DATA_DIR;
  if (!root) throw new Error("isolated data dir required");
  const taskId = "tk_existing0000000000001";
  const attempt = `${root}/agent-attempts/${taskId}`;
  await mkdir(attempt, { recursive: true });
  const marker = `${attempt}/keep.txt`;
  await writeFile(marker, "keep");
  const fake = fakeTransportFactory();
  await expect(runFxTask(taskInput({ taskId }), {
    transportFactory: fake.factory,
    binary: "fx",
  })).rejects.toMatchObject({ code: "spawn_failed" });
  expect(fake.transports).toHaveLength(0);
  expect(await exists(marker)).toBe(true);
});
