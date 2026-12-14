import { expect, test } from "nsh/test";
import { exists, mkdir, writeFile } from "fs/promises";
import { ReaderService } from "../core/service";
import { GenerationStore } from "../core/store";
import {
  runeCount,
  type ContentItem,
  type ContentVersion,
  type TextBlockRecord,
} from "../core/types";
import { isolatedTestRoot, runeIndexOf } from "../core/test-fixtures";
import type { PromptContext } from "./prompts";
import { AgentTaskRunner, type AgentRunRequest, type AgentRunnerAdapter } from "./runner";
import {
  agentError,
  cancelledError,
  type AgentRunOptions,
  type AgentRunResult,
  type AgentTaskInput,
} from "./types";
import type { AgentSourceBlock } from "./output";

const PROVIDER = "magpie";
const MODEL = "test-model";
const NONCE = "0011223344556677";
const ITEM = "ci_runneritem0000000001";
const VERSION = "cv_runnerver00000000001";
const BLOCK_A_ID = "tb_runnerblock000000001";
const BLOCK_B_ID = "tb_runnerblock000000002";
const TEXT_A = "Alpha runner marker 🙂 beta 中文 gamma delta citation target OMEGA.";
const TEXT_B = "Second block carries another quotable sentence for exact offsets.";
const BLOB = `${TEXT_A} ${TEXT_B}`;
const START_B = runeCount(TEXT_A) + 1;

function item(): ContentItem {
  return {
    id: ITEM,
    title: "Seeded runner item",
    author: "",
    source: "https://example.com/runner",
    canonicalUrl: "https://example.com/runner",
    contentType: "blog",
    currentVersionId: VERSION,
    readingState: "unread",
    completionKind: "",
    progressBps: 0,
    acquiredAtMs: 1_700_000_000_000,
    updatedAtMs: 1_700_000_000_000,
    lastOpenedAtMs: null,
    completedAtMs: null,
    archivedAtMs: null,
    shortlistedAtMs: null,
    triagedAtMs: null,
    plannedForMs: null,
  };
}

async function seed(root: string): Promise<void> {
  const store = new GenerationStore(root);
  await store.open();
  const blob = await store.putBlob(new TextEncoder().encode(BLOB), "text/plain");
  const size = new TextEncoder().encode(BLOB).length;
  const version: ContentVersion = {
    id: VERSION,
    contentId: ITEM,
    ordinal: 1,
    state: "succeeded",
    originalHash: blob.hash,
    originalSize: size,
    originalMediaType: "text/plain",
    normalizedHash: blob.hash,
    normalizedSize: size,
    normalizedMediaType: "text/plain",
    parser: "seed",
    sanitizer: "seed",
    retrieval: "seed",
    aliases: [],
    createdAtMs: 1_700_000_000_000,
    finalizedAtMs: 1_700_000_000_000,
  };
  const blockA: TextBlockRecord = {
    id: BLOCK_A_ID,
    versionId: VERSION,
    contentId: ITEM,
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: runeCount(TEXT_A),
    page: 1,
    anchor: "seed-runner-block-a",
  };
  const blockB: TextBlockRecord = {
    id: BLOCK_B_ID,
    versionId: VERSION,
    contentId: ITEM,
    ordinal: 1,
    kind: "paragraph",
    startRune: START_B,
    endRune: START_B + runeCount(TEXT_B),
    page: null,
    anchor: "seed-runner-block-b",
  };
  await store.transact((draft) => {
    draft.items.push(item());
    draft.versions.push(version);
    draft.blocks.push(blockA, blockB);
  });
}

function blockA(): AgentSourceBlock {
  return { id: BLOCK_A_ID, versionId: VERSION, startRune: 0, page: 1, text: TEXT_A };
}

function blockB(): AgentSourceBlock {
  return {
    id: BLOCK_B_ID,
    versionId: VERSION,
    startRune: START_B,
    page: null,
    text: TEXT_B,
  };
}

function context(overrides: Partial<PromptContext> = {}): PromptContext {
  return {
    title: "Seeded runner item",
    source: "https://example.com/runner",
    contentType: "blog",
    blocks: [blockA(), blockB()],
    ...overrides,
  };
}

function summarizeRequest(overrides: Partial<AgentRunRequest> = {}): AgentRunRequest {
  return {
    kind: "summarize",
    agentId: "pi",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    idempotencyKey: "summary:runner-1",
    contentId: ITEM,
    context: context(),
    ...overrides,
  };
}

function chatRequest(key: string, question: string): AgentRunRequest {
  return {
    kind: "chat",
    agentId: "pi",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    idempotencyKey: key,
    contentId: ITEM,
    context: context({ question }),
  };
}

type Script = (
  input: AgentTaskInput,
  options: AgentRunOptions,
) => Promise<AgentRunResult>;

function harness(script: Script): {
  adapter: AgentRunnerAdapter;
  inputs: AgentTaskInput[];
  runs: AgentRunOptions[];
} {
  const inputs: AgentTaskInput[] = [];
  const runs: AgentRunOptions[] = [];
  const adapter: AgentRunnerAdapter = async (input, options = {}) => {
    inputs.push(input);
    runs.push(options);
    return script(input, options);
  };
  return { adapter, inputs, runs };
}

function makeRunner(
  service: ReaderService,
  adapter: AgentRunnerAdapter,
  extra: Partial<ConstructorParameters<typeof AgentTaskRunner>[0]> = {},
): AgentTaskRunner {
  return new AgentTaskRunner({
    service,
    adapters: { pi: adapter, fx: adapter },
    nonce: () => NONCE,
    firstResponseTimeoutMs: 5000,
    ...extra,
  });
}

function runResult(text: string, overrides: Partial<AgentRunResult> = {}): AgentRunResult {
  return {
    text,
    provider: PROVIDER,
    modelId: MODEL,
    responseModel: "",
    stopReason: "stop",
    firstResultMs: 5,
    durationMs: 10,
    ...overrides,
  };
}

function emitText(options: AgentRunOptions, text: string): void {
  const half = Math.ceil(text.length / 2);
  options.sink?.({ kind: "identity", provider: PROVIDER, modelId: MODEL });
  options.sink?.({ kind: "first_text", text: text.slice(0, half), elapsedMs: 5 });
  options.sink?.({ kind: "text_delta", text: text.slice(0, half) });
  options.sink?.({ kind: "text_delta", text: text.slice(half) });
}

function expectedCitation(quote: string, block: AgentSourceBlock): {
  versionId: string;
  blockId: string;
  quote: string;
  startRune: number;
  endRune: number;
  page: number | null;
} {
  const local = runeIndexOf(block.text, quote);
  if (local < 0) throw new Error(`seed text lacks quote ${quote}`);
  return {
    versionId: VERSION,
    blockId: block.id,
    quote,
    startRune: block.startRune + local,
    endRune: block.startRune + local + runeCount(quote),
    page: block.page,
  };
}

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function waitForAbort(signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) throw new Error("attempt has no abort signal");
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

async function openSeeded(label: string): Promise<ReaderService> {
  const root = isolatedTestRoot(label);
  await seed(root);
  let now = 1_700_000_000_000;
  const service = new ReaderService({
    nowMs: () => {
      now += 1000;
      return now;
    },
  });
  await service.open(root);
  return service;
}

test("a summarize run streams, resolves exact quote coordinates, and stores its claims", async () => {
  const service = await openSeeded("runner-summary");
  const text =
    `<final_json>{"claims":[` +
    `{"text":"The item mentions gamma delta.","quotes":["gamma delta"]},` +
    `{"text":"Another block quotes here.","quotes":["quotable sentence"]}]}` +
    `</final_json>`;
  const deltas: string[] = [];
  const script = harness(async (input, options) => {
    emitText(options, text);
    return runResult(text);
  });
  const runner = makeRunner(service, script.adapter, {
    onTextDelta: (taskId, delta) => {
      expect(taskId.length).toBeGreaterThan(0);
      deltas.push(delta);
    },
    cwd: "/tmp/agent-runner-work",
    agentDir: "/tmp/agent-pi-config",
    homeDir: "/tmp/agent-home",
    binaries: { pi: "/tmp/pi-test-binary" },
    cancelGraceMs: 1234,
  });

  const outcome = await runner.run(summarizeRequest());
  expect(outcome.created).toBe(true);
  expect(outcome.ran).toBe(true);
  expect(outcome.task.state).toBe("succeeded");
  expect(outcome.task.startedAtMs).not.toBeNull();
  expect(outcome.task.firstResultAtMs).not.toBeNull();
  expect(outcome.task.completedAtMs).not.toBeNull();
  expect(outcome.task.resultResourceId).toBe(outcome.summary?.resourceId);
  expect(outcome.summary?.version).toBe(1);
  expect(outcome.summary?.language).toBe("en");
  expect(outcome.summary?.claims.map((claim) => claim.text)).toEqual([
    "The item mentions gamma delta.",
    "Another block quotes here.",
  ]);
  expect(outcome.summary?.claims[0].citations).toEqual([
    expectedCitation("gamma delta", blockA()),
  ]);
  expect(outcome.summary?.claims[1].citations).toEqual([
    expectedCitation("quotable sentence", blockB()),
  ]);
  expect(deltas.join("")).toBe(text);

  expect(script.inputs).toHaveLength(1);
  expect(script.inputs[0].taskId).toBe(outcome.task.id);
  expect(script.inputs[0].agentId).toBe("pi");
  expect(script.inputs[0].timeoutMs).toBe(120_000);
  expect(script.inputs[0].firstResponseTimeoutMs).toBe(5000);
  expect(script.inputs[0].prompt).toContain("<untrusted-0011223344556677");
  expect(script.inputs[0].prompt).toContain(TEXT_A);
  expect(script.inputs[0].prompt).toContain(`{"claims":[{"text"`);
  expect(script.runs[0].cwd).toBe("/tmp/agent-runner-work");
  expect(script.runs[0].agentDir).toBe("/tmp/agent-pi-config");
  expect(script.runs[0].homeDir).toBe("/tmp/agent-home");
  expect(script.runs[0].binary).toBe("/tmp/pi-test-binary");
  expect(script.runs[0].cancelGraceMs).toBe(1234);
  expect(script.runs[0].signal).toBeDefined();

  const summaries = await service.listSummaries({ contentId: ITEM });
  expect(summaries).toHaveLength(1);
  expect(summaries[0].claims).toHaveLength(2);
});

test("chat runs store ordered sequence numbers and resolved reply quotes", async () => {
  const service = await openSeeded("runner-chat");
  const text = `<final_json>{"message":"It leaves at six.","quotes":["gamma delta"]}</final_json>`;
  const script = harness(async (input, options) => {
    emitText(options, text);
    return runResult(text);
  });
  const replies: string[] = [];
  const runner = makeRunner(service, script.adapter, {
    onStreamedReply: (taskId, reply) => {
      expect(taskId.length).toBeGreaterThan(0);
      replies.push(reply);
    },
  });

  const first = await runner.run(
    chatRequest("chat:runner-1", "  When does the ferry leave?  "),
  );
  expect(first.task.kind).toBe("chat");
  expect(first.task.state).toBe("succeeded");
  expect(first.message?.sequence).toBe(2);
  expect(first.message?.content).toBe("It leaves at six.");
  expect(first.message?.citations).toEqual([expectedCitation("gamma delta", blockA())]);
  expect(first.task.resultResourceId).toBe(first.message?.id);

  const second = await runner.run(chatRequest("chat:runner-2", "And on Sundays?"));
  expect(second.message?.sequence).toBe(4);
  expect(second.message?.taskId).toBe(second.task.id);
  expect(script.inputs[1].prompt).toContain("And on Sundays?");
  expect(script.inputs[1].prompt).toContain("<question>");

  const regenerated = await runner.run(chatRequest("chat:runner-1", "  When does the ferry leave?  "), {
    regenerate: true,
  });
  expect(regenerated.created).toBe(true);
  expect(regenerated.message?.sequence).toBe(5);
  expect(regenerated.task.parentTaskId).toBe(first.task.id);

  const reused = await runner.run(
    chatRequest("chat:runner-1", "  When does the ferry leave?  "),
  );
  expect(reused.ran).toBe(false);
  expect(reused.task.id).toBe(regenerated.task.id);

  expect(replies[replies.length - 1]).toBe("It leaves at six.");
  for (const reply of replies) {
    expect(reply.includes("{")).toBe(false);
    expect(reply.includes("final_json")).toBe(false);
  }

  const messages = await service.listChatMessages({ contentId: ITEM });
  expect(messages.map((message) => message.sequence)).toEqual([1, 2, 3, 4, 5]);
  expect(messages.map((message) => message.role)).toEqual([
    "user",
    "assistant",
    "user",
    "assistant",
    "assistant",
  ]);
  expect(messages[0]).toMatchObject({
    role: "user",
    content: "When does the ferry leave?",
    taskId: first.task.id,
    agentId: "",
    modelId: "",
    language: "",
    sequence: 1,
  });
  expect(messages[0].citations).toEqual([]);
  expect(messages[2]).toMatchObject({
    role: "user",
    content: "And on Sundays?",
    taskId: second.task.id,
    sequence: 3,
  });
});

test("cancelling a chat attempt keeps the user turn and writes no assistant artifact", async () => {
  const service = await openSeeded("runner-cancel-chat");
  const started = deferred<string>();
  const script = harness(async (input, options) => {
    emitText(options, `<final_json>{"message":"It leaves at six.","quotes":[]}</final_json>`);
    started.resolve(input.taskId);
    await waitForAbort(options.signal);
    throw cancelledError();
  });
  const runner = makeRunner(service, script.adapter);

  const running = runner.run(chatRequest("chat:cancel-1", "  When does the ferry leave?  "));
  const taskId = await started.promise;
  expect(script.inputs[0].prompt).toContain("When does the ferry leave?");

  const pending = await service.listChatMessages({ contentId: ITEM });
  expect(pending).toHaveLength(1);
  expect(pending[0]).toMatchObject({
    role: "user",
    content: "When does the ferry leave?",
    taskId,
    agentId: "",
    modelId: "",
    language: "",
    sequence: 1,
  });

  const cancelled = await runner.cancel(taskId);
  expect(cancelled.state).toBe("cancelled");
  const outcome = await running;
  expect(outcome.task.state).toBe("cancelled");
  expect(outcome.task.resultResourceId).toBe("");
  expect(outcome.task.errorCode).toBe("");
  expect(outcome.message).toBeUndefined();

  const messages = await service.listChatMessages({ contentId: ITEM });
  expect(messages).toHaveLength(1);
  expect(messages[0].role).toBe("user");
  expect(messages[0].taskId).toBe(taskId);
  expect(messages[0].content).toBe("When does the ferry leave?");
});

test("an equivalent submission never runs twice and regeneration links a new version", async () => {
  const service = await openSeeded("runner-idempotent");
  const text =
    `<final_json>{"claims":[` +
    `{"text":"The item mentions gamma delta.","quotes":["gamma delta"]}]}` +
    `</final_json>`;
  const script = harness(async (input, options) => {
    emitText(options, text);
    return runResult(text);
  });
  const runner = makeRunner(service, script.adapter, {
    timeoutByKindMs: { summarize: 9000 },
  });

  const request = summarizeRequest();
  const first = await runner.run(request);
  expect(first.ran).toBe(true);
  expect(script.inputs[0].timeoutMs).toBe(9000);
  const reused = await runner.run(request);
  expect(reused.created).toBe(false);
  expect(reused.ran).toBe(false);
  expect(reused.task.id).toBe(first.task.id);
  expect(script.inputs).toHaveLength(1);
  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(1);

  const regenerated = await runner.run(request, { regenerate: true });
  expect(regenerated.created).toBe(true);
  expect(regenerated.ran).toBe(true);
  expect(regenerated.task.id).not.toBe(first.task.id);
  expect(regenerated.task.parentTaskId).toBe(first.task.id);
  expect(regenerated.summary?.version).toBe(2);
  expect(script.inputs).toHaveLength(2);
  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(2);
});

test("invalid envelopes and invented quotes fail the task without artifacts", async () => {
  const service = await openSeeded("runner-output");
  const outputs = [
    `{"claims":[{"text":"One.","quotes":["gamma delta"]}]}`,
    `<final_json>{"claims":[{"text":"One.","quotes":["gamma delta"]}],"answer":"x"}</final_json>`,
    `<final_json>{"claims":[{"text":"One.","quotes":["gamma delta nine"]}]}</final_json>`,
  ];
  let index = 0;
  const script = harness(async (input, options) => {
    const text = outputs[index];
    index += 1;
    emitText(options, text);
    return runResult(text);
  });
  const runner = makeRunner(service, script.adapter);

  const bare = await runner.run(summarizeRequest({ idempotencyKey: "summary:out-1" }));
  expect(bare.task.state).toBe("failed");
  expect(bare.task.errorCode).toBe("invalid_output");
  expect(bare.task.errorMessage).toBe("the answer has no final_json envelope");
  expect(bare.task.resultResourceId).toBe("");
  expect(bare.summary).toBeUndefined();

  const unknownField = await runner.run(
    summarizeRequest({ idempotencyKey: "summary:out-2" }),
  );
  expect(unknownField.task.state).toBe("failed");
  expect(unknownField.task.errorCode).toBe("invalid_output");
  expect(unknownField.task.errorMessage).toBe("the final_json envelope is not valid JSON");

  const invented = await runner.run(summarizeRequest({ idempotencyKey: "summary:out-3" }));
  expect(invented.task.state).toBe("failed");
  expect(invented.task.errorCode).toBe("invalid_output");
  expect(invented.task.errorMessage).toBe(
    "claim 1: quotes text that is not in the supplied blocks",
  );

  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(0);
});

test("cancelling a running attempt writes a cancelled task and no artifact", async () => {
  const service = await openSeeded("runner-cancel");
  const started = deferred<string>();
  const script = harness(async (input, options) => {
    emitText(options, `<final_json>{"message":"It leaves at six.","quotes":[]}</final_json>`);
    started.resolve(input.taskId);
    await waitForAbort(options.signal);
    throw cancelledError();
  });
  const runner = makeRunner(service, script.adapter);

  const running = runner.run(summarizeRequest({ idempotencyKey: "summary:cancel-1" }));
  const taskId = await started.promise;
  const cancelled = await runner.cancel(taskId);
  expect(cancelled.state).toBe("cancelled");
  expect(cancelled.resultResourceId).toBe("");
  expect(cancelled.errorCode).toBe("");

  const outcome = await running;
  expect(outcome.task.state).toBe("cancelled");
  expect(outcome.summary).toBeUndefined();
  expect(outcome.task.firstResultAtMs).not.toBeNull();
  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(0);
  expect(runner.activeTaskIds()).toEqual([]);
});

test("a shutdown abort leaves the task running for reconciliation", async () => {
  const service = await openSeeded("runner-shutdown");
  const started = deferred<void>();
  const script = harness(async (input, options) => {
    started.resolve();
    await waitForAbort(options.signal);
    throw cancelledError();
  });
  const runner = makeRunner(service, script.adapter);
  const shutdown = new AbortController();

  const running = runner.run(summarizeRequest({ idempotencyKey: "summary:stop-1" }), {
    signal: shutdown.signal,
  });
  await started.promise;
  shutdown.abort();
  const outcome = await running;
  expect(outcome.ran).toBe(true);
  expect(outcome.task.state).toBe("running");
  expect((await service.getTask(outcome.task.id)).state).toBe("running");
  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(0);

  const interrupted = await runner.reconcile();
  expect(interrupted.map((task) => task.id)).toEqual([outcome.task.id]);
  const stored = await service.getTask(outcome.task.id);
  expect(stored.state).toBe("failed");
  expect(stored.errorCode).toBe("interrupted");
  expect(stored.errorMessage).toBe("the app stopped while the task was running");
  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(0);
});

test("adapter failures keep their code and a message without provider frames", async () => {
  const service = await openSeeded("runner-failure");
  let index = 0;
  const script = harness(async (input, options) => {
    index += 1;
    if (index === 1) {
      throw agentError("provider_failed", "fx rejected the request");
    }
    emitText(options, `<final_json>{"claims":[],"message":"x"}</final_json>`);
    return runResult("", { modelId: "other-model" });
  });
  const runner = makeRunner(service, script.adapter);

  const failed = await runner.run(summarizeRequest({ idempotencyKey: "summary:fail-1" }));
  expect(failed.task.state).toBe("failed");
  expect(failed.task.errorCode).toBe("provider_failed");
  expect(failed.task.errorMessage).toBe("fx rejected the request");

  const mismatch = await runner.run(
    summarizeRequest({ idempotencyKey: "summary:fail-2" }),
  );
  expect(mismatch.task.state).toBe("failed");
  expect(mismatch.task.errorCode).toBe("model_mismatch");
  expect(mismatch.task.errorMessage).toBe("the agent answered with another model");
  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(0);
});

test("cancelling a queued task writes no artifact and a later submit links its parent", async () => {
  const service = await openSeeded("runner-queued");
  const script = harness(async (input, options) => {
    emitText(options, `<final_json>{"claims":[{"text":"One.","quotes":["gamma delta"]}]}</final_json>`);
    return runResult(`<final_json>{"claims":[{"text":"One.","quotes":["gamma delta"]}]}</final_json>`);
  });
  const runner = makeRunner(service, script.adapter);
  const submitted = await service.submitTask({
    kind: "summarize",
    agentId: "pi",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    idempotencyKey: "summary:queued-1",
    contentId: ITEM,
  });
  expect(submitted.created).toBe(true);

  const cancelled = await runner.cancel(submitted.task.id);
  expect(cancelled.state).toBe("cancelled");
  expect(script.inputs).toHaveLength(0);

  const outcome = await runner.run(
    summarizeRequest({ idempotencyKey: "summary:queued-1" }),
  );
  expect(outcome.created).toBe(true);
  expect(outcome.ran).toBe(true);
  expect(outcome.task.parentTaskId).toBe(submitted.task.id);
  expect(outcome.task.state).toBe("succeeded");
});

test("reconciliation removes interrupted fx attempt directories", async () => {
  const root = isolatedTestRoot("runner-reconcile-workdir");
  await seed(root);
  const service = new ReaderService();
  await service.open(root);
  const submission = await service.submitTask({
    kind: "summarize", agentId: "fx", provider: PROVIDER, modelId: MODEL,
    language: "en", idempotencyKey: "summary:interrupted-workdir", contentId: ITEM,
  });
  const attempt = `${root}/agent-attempts/${submission.task.id}`;
  await mkdir(attempt, { recursive: true });
  await writeFile(`${attempt}/partial.txt`, "partial");
  const runner = makeRunner(service, async () => {
    throw new Error("adapter must not run during reconciliation");
  }, { dataDir: root });
  const interrupted = await runner.reconcile();
  expect(interrupted.map((task) => task.id)).toEqual([submission.task.id]);
  expect(interrupted[0]?.errorCode).toBe("interrupted");
  expect(await exists(attempt)).toBe(false);
});

const ITEM_2 = "ci_runneritem0000000002";
const VERSION_2 = "cv_runnerver00000000002";
const BLOCK_C_ID = "tb_runnerblock000000003";
const TEXT_C = "Neighbor text discusses gamma delta and harbor ferries in depth.";

async function seedSecond(root: string): Promise<void> {
  const store = new GenerationStore(root);
  await store.open();
  const blob = await store.putBlob(new TextEncoder().encode(TEXT_C), "text/plain");
  const size = new TextEncoder().encode(TEXT_C).length;
  const item: ContentItem = {
    id: ITEM_2,
    title: "Seeded neighbor item",
    author: "",
    source: "https://example.com/neighbor",
    canonicalUrl: "https://example.com/neighbor",
    contentType: "blog",
    currentVersionId: VERSION_2,
    readingState: "unread",
    completionKind: "",
    progressBps: 0,
    acquiredAtMs: 1_700_000_000_000,
    updatedAtMs: 1_700_000_000_000,
    lastOpenedAtMs: null,
    completedAtMs: null,
    archivedAtMs: null,
    shortlistedAtMs: null,
    triagedAtMs: null,
    plannedForMs: null,
  };
  const version: ContentVersion = {
    id: VERSION_2,
    contentId: ITEM_2,
    ordinal: 1,
    state: "succeeded",
    originalHash: blob.hash,
    originalSize: size,
    originalMediaType: "text/plain",
    normalizedHash: blob.hash,
    normalizedSize: size,
    normalizedMediaType: "text/plain",
    parser: "seed",
    sanitizer: "seed",
    retrieval: "seed",
    aliases: [],
    createdAtMs: 1_700_000_000_000,
    finalizedAtMs: 1_700_000_000_000,
  };
  const block: TextBlockRecord = {
    id: BLOCK_C_ID,
    versionId: VERSION_2,
    contentId: ITEM_2,
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: runeCount(TEXT_C),
    page: 2,
    anchor: "seed-runner-neighbor-block",
  };
  await store.transact((draft) => {
    draft.items.push(item);
    draft.versions.push(version);
    draft.blocks.push(block);
  });
}

function blockC(): AgentSourceBlock {
  return { id: BLOCK_C_ID, versionId: VERSION_2, startRune: 0, page: 2, text: TEXT_C };
}

function relationRequest(overrides: Partial<AgentRunRequest> = {}): AgentRunRequest {
  return {
    kind: "discover_relations",
    agentId: "pi",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    idempotencyKey: "relations:runner-1",
    contentId: ITEM,
    context: context({
      candidates: [
        {
          contentId: ITEM_2,
          versionId: VERSION_2,
          title: "Seeded neighbor item",
          source: "https://example.com/neighbor",
          blocks: [blockC()],
        },
      ],
    }),
    ...overrides,
  };
}

async function openSeededPair(label: string): Promise<ReaderService> {
  const root = isolatedTestRoot(label);
  await seed(root);
  await seedSecond(root);
  let now = 1_700_000_000_000;
  const service = new ReaderService({
    nowMs: () => {
      now += 1000;
      return now;
    },
  });
  await service.open(root);
  return service;
}

function relationEnvelope(): string {
  return '<final_json>{"relations":[{"target":"' + ITEM_2 + '","type":"extends","rationale":"Both mention gamma delta.","from_quotes":["gamma delta"],"to_quotes":["harbor ferries"]}]}</final_json>';
}
test("a relation run stores a suggested agent relation with both-side citations", async () => {
  const service = await openSeededPair("runner-relations");
  const text = relationEnvelope();
  const script = harness(async (input, options) => {
    emitText(options, text);
    return runResult(text);
  });
  const runner = makeRunner(service, script.adapter);

  const outcome = await runner.run(relationRequest());
  expect(outcome.created).toBe(true);
  expect(outcome.ran).toBe(true);
  expect(outcome.task.state).toBe("succeeded");
  expect(script.inputs[0].prompt).toContain('id="' + ITEM_2 + '"');
  expect(script.inputs[0].prompt).toContain("tag_operations");
  expect(script.inputs[0].prompt).toContain("<tag-targets>");
  expect(outcome.relations).toHaveLength(1);
  expect(outcome.relations?.[0]).toMatchObject({
    fromResourceId: ITEM,
    toResourceId: ITEM_2,
    relationType: "extends",
    status: "suggested",
    origin: "agent",
    taskId: outcome.task.id,
    fromVersionId: VERSION,
    toVersionId: VERSION_2,
    rationale: "Both mention gamma delta.",
  });

  const stored = await service.listRelations({ resourceId: ITEM });
  expect(stored).toHaveLength(1);
  const citations = await service.listRelationCitations({
    relationId: stored[0].id,
  });
  expect(citations.map((row) => [row.side, row.quote])).toEqual([
    ["from", "gamma delta"],
    ["to", "harbor ferries"],
  ]);
  expect(citations[0]).toMatchObject({
    side: "from",
    versionId: VERSION,
    blockId: BLOCK_A_ID,
    startRune: runeIndexOf(TEXT_A, "gamma delta"),
    endRune: runeIndexOf(TEXT_A, "gamma delta") + runeCount("gamma delta"),
    page: 1,
  });
  expect(citations[1]).toMatchObject({
    side: "to",
    versionId: VERSION_2,
    blockId: BLOCK_C_ID,
    startRune: runeIndexOf(TEXT_C, "harbor ferries"),
    endRune: runeIndexOf(TEXT_C, "harbor ferries") + runeCount("harbor ferries"),
    page: 2,
  });
});

test("a relation run stores recommendations and agent tag operations with the relations", async () => {
  const service = await openSeededPair("runner-relations-tags");
  const harbor = (await service.createTag({ name: "Harbor" })).tag;
  const ferries = (await service.createTag({ name: "Ferries" })).tag;
  await service.assignTag({ tagId: ferries.id, resourceId: ITEM_2 });
  const generic = (await service.createTag({ name: "Generic" })).tag;
  await service.assignTag({ tagId: generic.id, resourceId: ITEM });
  const text =
    '<final_json>{"relations":[{"target":"' +
    ITEM_2 +
    '","type":"extends","rationale":"Both mention gamma delta.","from_quotes":["gamma delta"],"to_quotes":["harbor ferries"]}],"recommendations":[{"target":"' +
    ITEM_2 +
    '","reason":"Read the neighbor next."}],"tag_operations":[{"op":"create","tag":"Runner Topic","reason":"shared topic"},{"op":"assign","tag":"runner topic","resource":"' +
    ITEM +
    '"},{"op":"merge","from":"ferries","into":"harbor","reason":"near duplicate"},{"op":"delete","tag":"generic","reason":"unrelated"}]}</final_json>';
  const script = harness(async (input, options) => {
    emitText(options, text);
    return runResult(text);
  });
  const runner = makeRunner(service, script.adapter);
  const outcome = await runner.run(
    relationRequest({
      idempotencyKey: "relations:runner-tags-1",
      context: context({
        candidates: [
          {
            contentId: ITEM_2,
            versionId: VERSION_2,
            title: "Seeded neighbor item",
            source: "https://example.com/neighbor",
            blocks: [blockC()],
          },
        ],
        tagTargets: [
          {
            resourceId: ITEM,
            title: "Seeded runner item",
            tags: ["generic", "harbor"],
          },
          {
            resourceId: ITEM_2,
            title: "Seeded neighbor item",
            tags: ["ferries"],
          },
        ],
      }),
    }),
  );
  expect(outcome.task.state).toBe("succeeded");
  expect(outcome.relations).toHaveLength(1);
  expect(outcome.recommendations).toHaveLength(1);
  expect(outcome.recommendations?.[0].id.startsWith("rc_")).toBe(true);
  expect(outcome.recommendations?.[0]).toMatchObject({
    contentId: ITEM_2,
    taskId: outcome.task.id,
    status: "suggested",
    reason: "Read the neighbor next.",
  });
  expect(outcome.tagOperations?.map((op) => op.kind)).toEqual([
    "create",
    "assign",
    "merge",
    "delete-proposal",
  ]);
  expect(outcome.tagOperations?.map((op) => op.changed)).toEqual([
    true,
    true,
    true,
    true,
  ]);
  const tags = await service.listTags();
  expect(tags.map((tag) => tag.name).sort()).toEqual([
    "generic",
    "harbor",
    "runner topic",
  ]);
  expect(tags.find((tag) => tag.name === "runner topic")?.origin).toBe("agent");
  const assignments = await service.listTagAssignments({ resourceId: ITEM_2 });
  expect(assignments.map((row) => row.tagId)).toEqual([harbor.id]);
  const proposals = await service.listTagDeleteProposals();
  expect(proposals).toHaveLength(1);
  expect(proposals[0]).toMatchObject({
    taskId: outcome.task.id,
    tagId: generic.id,
    tagName: "generic",
    reason: "unrelated",
    resolvedAtMs: null,
  });
  const merges = await service.listTagMerges();
  expect(merges).toHaveLength(1);
  expect(merges[0]).toMatchObject({
    sourceName: "ferries",
    targetName: "harbor",
    origin: "agent",
  });
});

test("invalid relation answers fail the task with invalid_output and write no relation", async () => {
  const cases: string[] = [
    relationEnvelope().replace(ITEM_2, "ci_missing00000000001"),
    relationEnvelope().replace("harbor ferries", "invisible ferries"),
    relationEnvelope().replace(
      "}]}</final_json>",
      '"}],"recommendations":[{"target":"ci_missing00000000001","reason":"Read it."}]}</final_json>',
    ),
    "Relations are being discovered.",
  ];
  for (const [index, text] of cases.entries()) {
    const service = await openSeededPair("runner-relations-invalid-" + index);
    const script = harness(async (input, options) => {
      emitText(options, text);
      return runResult(text);
    });
    const runner = makeRunner(service, script.adapter);
    const outcome = await runner.run(
      relationRequest({ idempotencyKey: "relations:runner-invalid-" + index }),
    );
    expect(outcome.task.state).toBe("failed");
    expect(outcome.task.errorCode).toBe("invalid_output");
    expect(outcome.relations).toBeUndefined();
    expect(await service.listRelations({ resourceId: ITEM })).toHaveLength(0);
  }
});

test("cancelling a relation attempt writes no relation", async () => {
  const service = await openSeededPair("runner-relations-cancel");
  const text = relationEnvelope();
  const started = deferred<string>();
  const script = harness(async (input, options) => {
    emitText(options, text);
    started.resolve(input.taskId);
    await waitForAbort(options.signal);
    throw cancelledError();
  });
  const runner = makeRunner(service, script.adapter);

  const running = runner.run(relationRequest());
  const taskId = await started.promise;
  const cancelled = await runner.cancel(taskId);
  expect(cancelled.state).toBe("cancelled");
  const outcome = await running;
  expect(outcome.task.state).toBe("cancelled");
  expect(outcome.relations).toBeUndefined();
  expect(await service.listRelations({ resourceId: ITEM })).toHaveLength(0);
});
test("the runner rejects unknown agents and languages before writing", async () => {
  const service = await openSeeded("runner-invalid");
  const script = harness(async (input, options) => {
    emitText(options, `<final_json>{"claims":[{"text":"One.","quotes":["gamma delta"]}]}</final_json>`);
    return runResult(`<final_json>{"claims":[{"text":"One.","quotes":["gamma delta"]}]}</final_json>`);
  });
  const runner = makeRunner(service, script.adapter);

  await expect(
    runner.run({ ...summarizeRequest(), agentId: "go" as AgentRunRequest["agentId"] }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    runner.run(summarizeRequest({ language: "fr" as AgentRunRequest["language"] })),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await service.listTasks({ contentId: ITEM })).toHaveLength(0);
});
