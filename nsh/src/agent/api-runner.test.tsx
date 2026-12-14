import { expect, test } from "nsh/test";
import {
  cancelAgentTask,
  createAgentTaskApi,
  getTask,
  listSummaries,
  listTasks,
  open,
  reconcileAgentTasks,
  runAgentTask,
  startTask,
  submitTask,
} from "../api/reader-core";
import { ReaderService } from "../core/service";
import { GenerationStore } from "../core/store";
import {
  runeCount,
  type ContentItem,
  type ContentVersion,
  type TextBlockRecord,
} from "../core/types";
import { isolatedTestRoot, runeIndexOf } from "../core/test-fixtures";
import type { AgentSourceBlock } from "./output";
import type { AgentRunRequest, AgentRunnerAdapter } from "./runner";
import { cancelledError } from "./types";
import type { AgentRunOptions, AgentRunResult, AgentTaskInput } from "./types";

const PROVIDER = "magpie";
const MODEL = "test-model";
const ITEM = "ci_runnerapiitem000000001";
const VERSION = "cv_runnerapiver00000001";
const BLOCK_ID = "tb_runnerapiblock0000001";
const TEXT_A = "Alpha runner api marker 🙂 beta gamma delta citation target OMEGA.";
const TEXT_B = "Second api block carries another quotable sentence for offsets.";
const BLOB = `${TEXT_A} ${TEXT_B}`;
const START_B = runeCount(TEXT_A) + 1;

function item(): ContentItem {
  return {
    id: ITEM,
    title: "Seeded runner api item",
    author: "",
    source: "https://example.com/runner-api",
    canonicalUrl: "https://example.com/runner-api",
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
  const blocks: TextBlockRecord[] = [
    {
      id: BLOCK_ID,
      versionId: VERSION,
      contentId: ITEM,
      ordinal: 0,
      kind: "paragraph",
      startRune: 0,
      endRune: runeCount(TEXT_A),
      page: 1,
      anchor: "seed-runner-api-a",
    },
    {
      id: "tb_runnerapiblock0000002",
      versionId: VERSION,
      contentId: ITEM,
      ordinal: 1,
      kind: "paragraph",
      startRune: START_B,
      endRune: START_B + runeCount(TEXT_B),
      page: null,
      anchor: "seed-runner-api-b",
    },
  ];
  await store.transact((draft) => {
    draft.items.push(item());
    draft.versions.push(version);
    draft.blocks.push(...blocks);
  });
}

function sourceBlocks(): AgentSourceBlock[] {
  return [
    {
      id: BLOCK_ID,
      versionId: VERSION,
      startRune: 0,
      page: 1,
      text: TEXT_A,
    },
    {
      id: "tb_runnerapiblock0000002",
      versionId: VERSION,
      startRune: START_B,
      page: null,
      text: TEXT_B,
    },
  ];
}

function summarizeRequest(overrides: Partial<AgentRunRequest> = {}): AgentRunRequest {
  return {
    kind: "summarize",
    agentId: "pi",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    idempotencyKey: "summary:runner-api-1",
    contentId: ITEM,
    context: {
      title: "Seeded runner api item",
      source: "https://example.com/runner-api",
      contentType: "blog",
      blocks: sourceBlocks(),
    },
    ...overrides,
  };
}

function runResult(text: string): AgentRunResult {
  return {
    text,
    provider: PROVIDER,
    modelId: MODEL,
    responseModel: "",
    stopReason: "stop",
    firstResultMs: 5,
    durationMs: 10,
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

function harness(script: (input: AgentTaskInput, options: AgentRunOptions) => Promise<AgentRunResult>): {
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

const SUMMARY_TEXT =
  `<final_json>{"claims":[` +
  `{"text":"The item mentions gamma delta.","quotes":["gamma delta"]}]}` +
  `</final_json>`;

test("the public agent task api runs, streams, and reuses an equivalent task", async () => {
  const root = isolatedTestRoot("runner-api-run");
  await seed(root);
  let now = 1_700_000_000_000;
  const service = new ReaderService({
    nowMs: () => {
      now += 1000;
      return now;
    },
  });
  await service.open(root);

  const script = harness(async (input, options) => {
    const half = Math.ceil(SUMMARY_TEXT.length / 2);
    options.sink?.({ kind: "first_text", text: SUMMARY_TEXT.slice(0, half), elapsedMs: 5 });
    options.sink?.({ kind: "text_delta", text: SUMMARY_TEXT.slice(0, half) });
    options.sink?.({ kind: "text_delta", text: SUMMARY_TEXT.slice(half) });
    return runResult(SUMMARY_TEXT);
  });
  const api = createAgentTaskApi({
    service,
    adapters: { pi: script.adapter, fx: script.adapter },
  });
  const deltas: string[] = [];

  const outcome = await api.run({
    ...summarizeRequest(),
    cwd: "/tmp/runner-api-work",
    agentDir: "/tmp/runner-api-pi",
    homeDir: "/tmp/runner-api-home",
    binary: "/tmp/runner-api-pi-bin",
    onTextDelta: (taskId, delta) => {
      expect(taskId.length).toBeGreaterThan(0);
      deltas.push(delta);
    },
  });
  expect(outcome.created).toBe(true);
  expect(outcome.ran).toBe(true);
  expect(outcome.task.state).toBe("succeeded");
  expect(outcome.task.firstResultAtMs).not.toBeNull();
  expect(outcome.summary?.claims).toHaveLength(1);
  const startRune = runeIndexOf(TEXT_A, "gamma delta");
  expect(outcome.summary?.claims[0].citations).toEqual([
    {
      versionId: VERSION,
      blockId: BLOCK_ID,
      quote: "gamma delta",
      startRune,
      endRune: startRune + runeCount("gamma delta"),
      page: 1,
    },
  ]);
  expect(deltas.join("")).toBe(SUMMARY_TEXT);

  const run = script.runs[0];
  expect(run.cwd).toBe("/tmp/runner-api-work");
  expect(run.agentDir).toBe("/tmp/runner-api-pi");
  expect(run.homeDir).toBe("/tmp/runner-api-home");
  expect(run.binary).toBe("/tmp/runner-api-pi-bin");
  expect(script.inputs[0].prompt).toContain(TEXT_A);
  expect(script.inputs[0].timeoutMs).toBe(120_000);

  const reused = await api.run(summarizeRequest());
  expect(reused.created).toBe(false);
  expect(reused.ran).toBe(false);
  expect(reused.task.id).toBe(outcome.task.id);
  expect(script.inputs).toHaveLength(1);
  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(1);
});

test("the public agent task api cancels a live attempt without an artifact", async () => {
  const root = isolatedTestRoot("runner-api-cancel");
  await seed(root);
  let now = 1_700_000_000_000;
  const service = new ReaderService({
    nowMs: () => {
      now += 1000;
      return now;
    },
  });
  await service.open(root);

  const started = deferred<string>();
  const script = harness(async (input, options) => {
    options.sink?.({ kind: "text_delta", text: "<final_json>" });
    started.resolve(input.taskId);
    await waitForAbort(options.signal);
    throw cancelledError();
  });
  const api = createAgentTaskApi({
    service,
    adapters: { pi: script.adapter, fx: script.adapter },
  });

  const running = api.run(summarizeRequest({ idempotencyKey: "summary:runner-api-cancel" }));
  const taskId = await started.promise;
  const cancelled = await api.cancel(taskId);
  expect(cancelled.state).toBe("cancelled");
  const outcome = await running;
  expect(outcome.task.state).toBe("cancelled");
  expect(outcome.summary).toBeUndefined();
  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(0);
});

test("the public agent task api reconciles interrupted work", async () => {
  const root = isolatedTestRoot("runner-api-reconcile");
  await seed(root);
  let now = 1_700_000_000_000;
  const service = new ReaderService({
    nowMs: () => {
      now += 1000;
      return now;
    },
  });
  await service.open(root);
  const api = createAgentTaskApi({ service });

  const submitted = await service.submitTask({
    kind: "summarize",
    agentId: "pi",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    idempotencyKey: "summary:runner-api-interrupted",
    contentId: ITEM,
  });
  await service.startTask({ taskId: submitted.task.id });

  const interrupted = await api.reconcile();
  expect(interrupted.map((task) => task.id)).toEqual([submitted.task.id]);
  const stored = await service.getTask(submitted.task.id);
  expect(stored.state).toBe("failed");
  expect(stored.errorCode).toBe("interrupted");
  expect(await service.listSummaries({ contentId: ITEM })).toHaveLength(0);
});

test("the reader-core singletons share the open service", async () => {
  const root = isolatedTestRoot("runner-api-singleton");
  await seed(root);
  await open(root);

  await expect(
    runAgentTask({
      ...summarizeRequest(),
      agentId: "go" as AgentRunRequest["agentId"],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    runAgentTask(summarizeRequest({ kind: "discover_relations" as AgentRunRequest["kind"] })),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await listTasks({ contentId: ITEM })).toHaveLength(0);

  const submitted = await submitTask({
    kind: "summarize",
    agentId: "pi",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    idempotencyKey: "summary:runner-api-queued",
    contentId: ITEM,
  });
  expect(submitted.created).toBe(true);
  const cancelled = await cancelAgentTask(submitted.task.id);
  expect(cancelled.state).toBe("cancelled");
  expect((await getTask(submitted.task.id)).state).toBe("cancelled");

  const second = await submitTask({
    kind: "summarize",
    agentId: "pi",
    provider: PROVIDER,
    modelId: MODEL,
    language: "en",
    idempotencyKey: "summary:runner-api-running",
    contentId: ITEM,
  });
  await startTask({ taskId: second.task.id });
  const interrupted = await reconcileAgentTasks();
  expect(interrupted.map((task) => task.id)).toEqual([second.task.id]);
  const stored = await getTask(second.task.id);
  expect(stored.state).toBe("failed");
  expect(stored.errorCode).toBe("interrupted");
  expect(await listSummaries({ contentId: ITEM })).toHaveLength(0);
});
