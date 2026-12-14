import { expect, test } from "nsh/test";
import { ReaderService } from "./service";
import { GenerationStore, validateLibraryState } from "./store";
import { isolatedTestRoot, runeIndexOf } from "./test-fixtures";
import {
  CoreError,
  emptyLibraryState,
  runeCount,
  type AgentCitationInputAnchor,
  type CompleteRelationsTaskInput,
  type ContentItem,
  type ContentVersion,
  type LibraryStateV1,
  type SubmitTaskInput,
  type TextBlockRecord,
} from "./types";

const ITEM_A = "ci_agentitem000000000001";
const VER_A = "cv_agentver00000000000001";
const BLOCK_A = "tb_agentblock0000000001";
const TEXT_A =
  "Alpha agent marker 🙂 beta 中文 gamma delta citation target OMEGA. " +
  "Second sentence carries enough ordinary words for the service checks today.";

function seededItem(): ContentItem {
  return {
    id: ITEM_A,
    title: "Seeded agent item",
    author: "",
    source: "",
    canonicalUrl: "https://example.com/agent-item",
    contentType: "blog",
    currentVersionId: VER_A,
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
  const blob = await store.putBlob(new TextEncoder().encode(TEXT_A), "text/plain");
  const size = new TextEncoder().encode(TEXT_A).length;
  const version: ContentVersion = {
    id: VER_A,
    contentId: ITEM_A,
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
    id: BLOCK_A,
    versionId: VER_A,
    contentId: ITEM_A,
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: runeCount(TEXT_A),
    page: 1,
    anchor: "seed-agent-block",
  };
  await store.transact((draft) => {
    draft.items.push(seededItem());
    draft.versions.push(version);
    draft.blocks.push(block);
  });
}

async function storedState(root: string): Promise<LibraryStateV1> {
  const store = new GenerationStore(root);
  await store.open();
  return JSON.parse(JSON.stringify(store.state)) as LibraryStateV1;
}

async function openSeeded(root: string, nowRef: { now: number }): Promise<ReaderService> {
  await seed(root);
  const service = new ReaderService({ nowMs: () => nowRef.now });
  await service.open(root);
  return service;
}

function tick(nowRef: { now: number }, ms = 1000): number {
  nowRef.now += ms;
  return nowRef.now;
}

function citation(quote: string): AgentCitationInputAnchor {
  const startRune = runeIndexOf(TEXT_A, quote);
  if (startRune < 0) throw new Error(`seed text lacks quote ${quote}`);
  return {
    versionId: VER_A,
    blockId: BLOCK_A,
    quote,
    startRune,
    endRune: startRune + runeCount(quote),
    page: 1,
  };
}

const ITEM_B = "ci_agentitem000000000002";
const VER_B = "cv_agentver00000000000002";
const BLOCK_B = "tb_agentblock0000000002";
const TEXT_B =
  "Beta neighbor discusses harbor ferries and local reading in depth. " +
  "Second sentence keeps the fixture long enough for the service checks today.";

async function seedSecondItem(root: string): Promise<void> {
  const store = new GenerationStore(root);
  await store.open();
  const blob = await store.putBlob(new TextEncoder().encode(TEXT_B), "text/plain");
  const size = new TextEncoder().encode(TEXT_B).length;
  const item: ContentItem = {
    id: ITEM_B,
    title: "Seeded neighbor item",
    author: "",
    source: "",
    canonicalUrl: "https://example.com/agent-neighbor",
    contentType: "blog",
    currentVersionId: VER_B,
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
    id: VER_B,
    contentId: ITEM_B,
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
    id: BLOCK_B,
    versionId: VER_B,
    contentId: ITEM_B,
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: runeCount(TEXT_B),
    page: 2,
    anchor: "seed-agent-second-block",
  };
  await store.transact((draft) => {
    draft.items.push(item);
    draft.versions.push(version);
    draft.blocks.push(block);
  });
}

async function openSeededPair(
  root: string,
  nowRef: { now: number },
): Promise<ReaderService> {
  await seed(root);
  await seedSecondItem(root);
  const service = new ReaderService({ nowMs: () => nowRef.now });
  await service.open(root);
  return service;
}

function citationB(quote: string): AgentCitationInputAnchor {
  const startRune = runeIndexOf(TEXT_B, quote);
  if (startRune < 0) throw new Error(`seed text B lacks quote ${quote}`);
  return {
    versionId: VER_B,
    blockId: BLOCK_B,
    quote,
    startRune,
    endRune: startRune + runeCount(quote),
    page: 2,
  };
}

function submitInput(overrides: Partial<SubmitTaskInput> = {}): SubmitTaskInput {
  return {
    kind: "summarize",
    agentId: "pi",
    provider: "magpie",
    modelId: "test-model",
    language: "en",
    idempotencyKey: "summary:agent-1",
    contentId: ITEM_A,
    ...overrides,
  };
}

test("relation completion stores agent suggestions, replays, and dedupes", async () => {
  const root = isolatedTestRoot("agent-relations-complete");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const proposal = {
    targetId: ITEM_B,
    relationType: "extends" as const,
    rationale: "Both discuss harbor ferries.",
    fromVersionId: VER_A,
    toVersionId: VER_B,
    citations: [
      { side: "from" as const, ...citation("gamma delta") },
      { side: "to" as const, ...citationB("harbor ferries") },
    ],
  };

  const summaryTask = await service.submitTask(
    submitInput({ idempotencyKey: "summary:relations-kind-check" }),
  );
  await expect(
    service.completeRelationsTask({
      taskId: summaryTask.task.id,
      proposals: [proposal],
    }),
  ).rejects.toMatchObject({ code: "invalid" });

  const submitted = await service.submitTask(
    submitInput({
      kind: "discover_relations",
      idempotencyKey: "relations:agent-1",
    }),
  );
  tick(nowRef);
  await service.startTask({ taskId: submitted.task.id });

  await expect(
    service.completeRelationsTask({
      taskId: submitted.task.id,
      proposals: [{ ...proposal, rationale: " " }],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await service.listRelations({ resourceId: ITEM_A })).toHaveLength(0);
  expect((await service.getTask(submitted.task.id)).state).toBe("running");

  tick(nowRef);
  const completedAt = nowRef.now;
  const outcome = await service.completeRelationsTask({
    taskId: submitted.task.id,
    proposals: [proposal],
  });
  expect(outcome.task.state).toBe("succeeded");
  expect(outcome.task.completedAtMs).toBe(completedAt);
  expect(outcome.relations).toHaveLength(1);
  expect(outcome.task.resultResourceId).toBe(outcome.relations[0].id);
  expect(outcome.relations[0]).toMatchObject({
    fromResourceId: ITEM_A,
    toResourceId: ITEM_B,
    relationType: "extends",
    status: "suggested",
    origin: "agent",
    taskId: submitted.task.id,
    fromVersionId: VER_A,
    toVersionId: VER_B,
    rationale: "Both discuss harbor ferries.",
  });
  const citations = await service.listRelationCitations({
    relationId: outcome.relations[0].id,
  });
  expect(citations.map((row) => [row.side, row.quote])).toEqual([
    ["from", "gamma delta"],
    ["to", "harbor ferries"],
  ]);
  expect(citations[0]).toMatchObject({
    side: "from",
    ...citation("gamma delta"),
  });
  expect(citations[1]).toMatchObject({ side: "to", ...citationB("harbor ferries") });

  const replay = await service.completeRelationsTask({
    taskId: submitted.task.id,
    proposals: [proposal],
  });
  expect(replay.task.state).toBe("succeeded");
  expect(replay.relations.map((row) => row.id)).toEqual([outcome.relations[0].id]);
  expect(await service.listRelations({ resourceId: ITEM_A })).toHaveLength(1);

  const second = await service.submitTask(
    submitInput({
      kind: "discover_relations",
      idempotencyKey: "relations:agent-2",
    }),
  );
  await service.startTask({ taskId: second.task.id });
  const duplicate = await service.completeRelationsTask({
    taskId: second.task.id,
    proposals: [proposal],
  });
  expect(duplicate.relations.map((row) => row.id)).toEqual([outcome.relations[0].id]);
  expect(duplicate.relations[0].taskId).toBe(submitted.task.id);
  expect(await service.listRelations({ resourceId: ITEM_A })).toHaveLength(1);

  await service.dismissRelation({ relationId: outcome.relations[0].id });
  const third = await service.submitTask(
    submitInput({
      kind: "discover_relations",
      idempotencyKey: "relations:agent-3",
    }),
  );
  await service.startTask({ taskId: third.task.id });
  const afterDismissal = await service.completeRelationsTask({
    taskId: third.task.id,
    proposals: [proposal],
  });
  expect(afterDismissal.relations).toEqual([]);
  const stored = await service.listRelations({ resourceId: ITEM_A });
  expect(stored).toHaveLength(1);
  expect(stored[0].status).toBe("dismissed");
});

function discoveryProposal() {
  return {
    targetId: ITEM_B,
    relationType: "extends" as const,
    rationale: "Both discuss harbor ferries.",
    fromVersionId: VER_A,
    toVersionId: VER_B,
    citations: [
      { side: "from" as const, ...citation("gamma delta") },
      { side: "to" as const, ...citationB("harbor ferries") },
    ],
  };
}

async function runningDiscoveryTask(
  service: ReaderService,
  key: string,
): Promise<string> {
  const submitted = await service.submitTask(
    submitInput({ kind: "discover_relations", idempotencyKey: key }),
  );
  await service.startTask({ taskId: submitted.task.id });
  return submitted.task.id;
}

test("relation completion stores recommendations and tag operations in one transaction and replays without duplicates", async () => {
  const root = isolatedTestRoot("agent-relations-tags");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const harbor = (await service.createTag({ name: "Harbor" })).tag;
  const ferries = (await service.createTag({ name: "Ferries" })).tag;
  await service.assignTag({ tagId: ferries.id, resourceId: ITEM_B });
  const generic = (await service.createTag({ name: "Generic" })).tag;
  await service.assignTag({ tagId: generic.id, resourceId: ITEM_A });
  const taskId = await runningDiscoveryTask(service, "relations:tags-1");
  tick(nowRef);
  const completedAt = nowRef.now;
  const input: CompleteRelationsTaskInput = {
    taskId,
    proposals: [discoveryProposal()],
    recommendations: [{ targetId: ITEM_B, reason: "Read the neighbor next." }],
    tagOperations: [
      { kind: "create", name: "New Topic", reason: "shared topic" },
      { kind: "assign", name: "new topic", resourceId: ITEM_A, reason: "about this item" },
      { kind: "merge", source: "ferries", target: "harbor", reason: "near duplicate" },
      { kind: "delete-proposal", name: "generic", reason: "unrelated" },
    ],
  };
  const outcome = await service.completeRelationsTask(input);
  expect(outcome.task.state).toBe("succeeded");
  expect(outcome.task.completedAtMs).toBe(completedAt);
  expect(outcome.relations).toHaveLength(1);
  expect(outcome.recommendations).toHaveLength(1);
  expect(outcome.recommendations[0].id.startsWith("rc_")).toBe(true);
  expect(outcome.recommendations[0]).toMatchObject({
    contentId: ITEM_B,
    taskId,
    reason: "Read the neighbor next.",
    status: "suggested",
    createdAtMs: completedAt,
    dismissedAtMs: null,
  });
  expect(outcome.tagOperations.map((op) => op.kind)).toEqual([
    "create",
    "assign",
    "merge",
    "delete-proposal",
  ]);
  expect(outcome.tagOperations.map((op) => op.changed)).toEqual([
    true,
    true,
    true,
    true,
  ]);
  expect(outcome.tagOperations[0].tag).toMatchObject({
    name: "new topic",
    origin: "agent",
    createdAtMs: completedAt,
  });
  expect(outcome.tagOperations[1].assignment).toMatchObject({
    resourceId: ITEM_A,
    origin: "agent",
    reason: "about this item",
    taskId,
    createdAtMs: completedAt,
  });
  const merge = outcome.tagOperations[2].merge;
  if (!merge) throw new Error("merge outcome is missing");
  expect(merge).toMatchObject({
    sourceTagId: ferries.id,
    targetTagId: harbor.id,
    sourceName: "ferries",
    targetName: "harbor",
    origin: "agent",
    moved: 1,
    duplicate: 0,
    createdAtMs: completedAt,
  });
  expect(outcome.tagOperations[3].proposal).toMatchObject({
    taskId,
    tagId: generic.id,
    tagName: "generic",
    reason: "unrelated",
    createdAtMs: completedAt,
    resolvedAtMs: null,
  });
  expect((await service.listTags()).map((tag) => tag.name).sort()).toEqual([
    "generic",
    "harbor",
    "new topic",
  ]);
  const itemATagIds = (
    await service.listTagAssignments({ resourceId: ITEM_A })
  )
    .map((row) => row.tagId)
    .sort();
  expect(itemATagIds).toHaveLength(2);
  expect(itemATagIds).toContain(generic.id);
  expect(
    (await service.listTagAssignments({ resourceId: ITEM_B })).map(
      (row) => row.tagId,
    ),
  ).toEqual([harbor.id]);
  const audits = await service.listTagAuditRows();
  expect(
    audits.some(
      (row) => row.action === "create" && row.origin === "agent" && row.after === "new topic",
    ),
  ).toBe(true);
  expect(
    audits.some(
      (row) => row.action === "assign" && row.origin === "agent" && row.after === ITEM_A,
    ),
  ).toBe(true);
  expect(
    audits.some(
      (row) => row.action === "merge" && row.origin === "agent" && row.mergeId === merge.id,
    ),
  ).toBe(true);

  const undone = await service.undoTagMerge({ mergeId: merge.id });
  expect(undone.undoneAtMs).not.toBeNull();
  expect((await service.listTags()).map((tag) => tag.name).sort()).toEqual([
    "ferries",
    "generic",
    "harbor",
    "new topic",
  ]);
  expect(
    (await service.listTagAssignments({ resourceId: ITEM_B })).map(
      (row) => row.tagId,
    ),
  ).toEqual([ferries.id]);

  const before = await storedState(root);
  const replay = await service.completeRelationsTask(input);
  expect(replay.task.state).toBe("succeeded");
  expect(replay.relations.map((row) => row.id)).toEqual([
    outcome.relations[0].id,
  ]);
  expect(replay.recommendations.map((row) => row.id)).toEqual([
    outcome.recommendations[0].id,
  ]);
  expect(replay.tagOperations.map((op) => op.changed)).toEqual([
    false,
    false,
    false,
    false,
  ]);
  const after = await storedState(root);
  expect(after.generation).toBe(before.generation);
  expect(after.relations).toHaveLength(1);
  expect(after.readingRecommendations ?? []).toHaveLength(1);
  expect(after.tagDeleteProposals ?? []).toHaveLength(1);
  expect(after.tagMerges).toHaveLength(1);
  expect(after.tags).toHaveLength(before.tags.length);
  expect(after.tagAssignments).toHaveLength(before.tagAssignments.length);
});

test("a failed recommendation or tag operation rolls back the whole completion", async () => {
  const root = isolatedTestRoot("agent-relations-rollback");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  await service.readingCommand({ itemId: ITEM_B, action: "open" });
  const taskId = await runningDiscoveryTask(service, "relations:rollback-1");
  const generationBefore = (await storedState(root)).generation;
  await expect(
    service.completeRelationsTask({
      taskId,
      proposals: [discoveryProposal()],
      recommendations: [{ targetId: ITEM_B, reason: "Read it next." }],
      tagOperations: [{ kind: "create", name: "Rollback Topic", reason: "" }],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await service.listRelations({ resourceId: ITEM_A })).toHaveLength(0);
  expect(await service.listTags()).toEqual([]);
  expect((await storedState(root)).readingRecommendations ?? []).toHaveLength(0);
  expect((await service.getTask(taskId)).state).toBe("running");
  expect((await storedState(root)).generation).toBe(generationBefore);

  const archivedRoot = isolatedTestRoot("agent-relations-rollback-archived");
  const archivedNow = { now: 1_700_000_000_000 };
  const archivedService = await openSeededPair(archivedRoot, archivedNow);
  await archivedService.readingCommand({ itemId: ITEM_B, action: "archive" });
  const archivedTaskId = await runningDiscoveryTask(
    archivedService,
    "relations:rollback-archived",
  );
  await expect(
    archivedService.completeRelationsTask({
      taskId: archivedTaskId,
      proposals: [],
      recommendations: [{ targetId: ITEM_B, reason: "Read it next." }],
      tagOperations: [{ kind: "create", name: "Archived Topic", reason: "" }],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await archivedService.listTags()).toEqual([]);
  expect((await archivedService.getTask(archivedTaskId)).state).toBe("running");

  const lateRoot = isolatedTestRoot("agent-relations-rollback-late-tag");
  const lateNow = { now: 1_700_000_000_000 };
  const lateService = await openSeededPair(lateRoot, lateNow);
  const lateTaskId = await runningDiscoveryTask(
    lateService,
    "relations:rollback-late",
  );
  const lateGeneration = (await storedState(lateRoot)).generation;
  await expect(
    lateService.completeRelationsTask({
      taskId: lateTaskId,
      proposals: [discoveryProposal()],
      recommendations: [{ targetId: ITEM_B, reason: "Read it next." }],
      tagOperations: [
        { kind: "create", name: "Topic X", reason: "" },
        { kind: "assign", name: "topic x", resourceId: ITEM_A, reason: "" },
        { kind: "merge", source: "missing tag", target: "topic x", reason: "" },
      ],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await lateService.listRelations({ resourceId: ITEM_A })).toHaveLength(0);
  expect(await lateService.listTags()).toEqual([]);
  expect(await lateService.listTagAssignments({})).toEqual([]);
  expect((await storedState(lateRoot)).readingRecommendations ?? []).toHaveLength(0);
  expect((await lateService.getTask(lateTaskId)).state).toBe("running");
  expect((await storedState(lateRoot)).generation).toBe(lateGeneration);

  const mergedRoot = isolatedTestRoot("agent-relations-rollback-merged");
  const mergedNow = { now: 1_700_000_000_000 };
  const mergedService = await openSeededPair(mergedRoot, mergedNow);
  await mergedService.createTag({ name: "Ferries" });
  await mergedService.createTag({ name: "Harbor" });
  const mergedTaskId = await runningDiscoveryTask(
    mergedService,
    "relations:rollback-merged",
  );
  await expect(
    mergedService.completeRelationsTask({
      taskId: mergedTaskId,
      proposals: [],
      tagOperations: [
        { kind: "merge", source: "ferries", target: "harbor", reason: "" },
        { kind: "delete-proposal", name: "ferries", reason: "gone" },
      ],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect((await mergedService.listTags()).map((tag) => tag.name).sort()).toEqual([
    "ferries",
    "harbor",
  ]);
  expect(await mergedService.listTagMerges()).toEqual([]);
  expect(await mergedService.listTagDeleteProposals({ openOnly: false })).toEqual([]);
});

test("relation completion rejects malformed recommendations and tag operations before writing", async () => {
  const root = isolatedTestRoot("agent-relations-malformed");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const taskId = await runningDiscoveryTask(service, "relations:malformed-1");
  const generationBefore = (await storedState(root)).generation;
  const badInputs: unknown[] = [
    {
      taskId,
      proposals: [],
      recommendations: Array.from({ length: 5 }, () => ({
        targetId: ITEM_B,
        reason: "Read it next.",
      })),
    },
    {
      taskId,
      proposals: [],
      recommendations: [
        { targetId: ITEM_B, reason: "One." },
        { targetId: ITEM_B, reason: "Two." },
      ],
    },
    {
      taskId,
      proposals: [],
      recommendations: [{ targetId: ITEM_B, reason: " " }],
    },
    {
      taskId,
      proposals: [],
      recommendations: [{ targetId: ITEM_B, reason: "a".repeat(301) }],
    },
    {
      taskId,
      proposals: [],
      recommendations: [{ targetId: ITEM_B, reason: "Read it.", confidence: 1 }],
    },
    {
      taskId,
      proposals: [],
      tagOperations: [{ kind: "rename", name: "topic", reason: "" }],
    },
    {
      taskId,
      proposals: [],
      tagOperations: [
        { kind: "create", name: "topic", reason: "", resourceId: ITEM_A },
      ],
    },
    {
      taskId,
      proposals: [],
      tagOperations: [{ kind: "create", name: "   ", reason: "" }],
    },
    {
      taskId,
      proposals: [],
      tagOperations: [{ kind: "create", name: "a".repeat(65), reason: "" }],
    },
    {
      taskId,
      proposals: [],
      tagOperations: [{ kind: "create", name: "topic", reason: "a".repeat(301) }],
    },
    {
      taskId,
      proposals: [],
      tagOperations: [{ kind: "merge", source: "Same", target: "same", reason: "" }],
    },
    {
      taskId,
      proposals: [],
      tagOperations: [
        { kind: "merge", source: "one", target: "two", reason: "" },
        { kind: "merge", source: "One", target: "Two", reason: "" },
      ],
    },
    {
      taskId,
      proposals: [],
      tagOperations: Array.from({ length: 9 }, (_, index) => ({
        kind: "create",
        name: `topic ${index + 1}`,
        reason: "",
      })),
    },
    {
      taskId,
      proposals: [],
      tagOperations: [{ kind: "assign", name: "topic", resourceId: "", reason: "" }],
    },
  ];
  for (const bad of badInputs) {
    await expect(
      service.completeRelationsTask(bad as CompleteRelationsTaskInput),
    ).rejects.toMatchObject({ code: "invalid" });
  }
  expect((await storedState(root)).generation).toBe(generationBefore);
  expect((await service.getTask(taskId)).state).toBe("running");
  expect(await service.listTags()).toEqual([]);
  expect(await service.listRelations({ resourceId: ITEM_A })).toHaveLength(0);
});

test("a delete proposal deletes only the tag layer on confirmation and preserves content", async () => {
  const root = isolatedTestRoot("agent-relations-delete-confirm");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const created = (await service.createTag({ name: "Disposable Old" })).tag;
  const tag = await service.renameTag({ tagId: created.id, name: "Disposable" });
  await service.assignTag({ tagId: tag.id, resourceId: ITEM_A });
  await service.assignTag({ tagId: tag.id, resourceId: ITEM_B });
  const badTaskId = await runningDiscoveryTask(service, "relations:delete-unknown");
  await expect(
    service.completeRelationsTask({
      taskId: badTaskId,
      proposals: [],
      tagOperations: [
        { kind: "delete-proposal", name: "no such tag", reason: "x" },
      ],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect((await service.listTags()).map((row) => row.name)).toEqual(["disposable"]);
  const taskId = await runningDiscoveryTask(service, "relations:delete-1");
  tick(nowRef);
  const proposedAt = nowRef.now;
  const outcome = await service.completeRelationsTask({
    taskId,
    proposals: [],
    tagOperations: [
      { kind: "delete-proposal", name: "disposable", reason: "generic and unrelated" },
    ],
  });
  expect(outcome.task.state).toBe("succeeded");
  expect(outcome.tagOperations[0].proposal).toMatchObject({
    taskId,
    tagId: tag.id,
    tagName: "disposable",
    reason: "generic and unrelated",
    createdAtMs: proposedAt,
    resolvedAtMs: null,
  });
  expect((await service.listTags()).map((row) => row.name)).toEqual(["disposable"]);
  const open = await service.listTagDeleteProposals();
  expect(open).toHaveLength(1);
  const proposalId = open[0].id;
  expect(proposalId.startsWith("dp_")).toBe(true);
  await expect(
    service.confirmTagDeleteProposal({ proposalId: "not-a-proposal" }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.confirmTagDeleteProposal({ proposalId: "dp_missing000000000001" }),
  ).rejects.toMatchObject({ code: "not_found" });
  tick(nowRef);
  const confirmedAt = nowRef.now;
  const deleted = await service.confirmTagDeleteProposal({ proposalId });
  expect(deleted).toMatchObject({ id: tag.id, name: "disposable" });
  expect(await service.listTags()).toEqual([]);
  expect(await service.getTagByName("disposable old")).toBeNull();
  expect(await service.getTagByName("disposable")).toBeNull();
  expect(await service.listTagAssignments({ resourceId: ITEM_A })).toEqual([]);
  expect(await service.listTagAssignments({ resourceId: ITEM_B })).toEqual([]);
  expect((await service.readerSnapshot(ITEM_A)).blocks.length).toBeGreaterThan(0);
  expect((await service.readerSnapshot(ITEM_B)).blocks.length).toBeGreaterThan(0);
  expect(await service.listTagDeleteProposals()).toEqual([]);
  const all = await service.listTagDeleteProposals({ openOnly: false });
  expect(all).toHaveLength(1);
  expect(all[0].resolvedAtMs).toBe(confirmedAt);
  await expect(
    service.confirmTagDeleteProposal({ proposalId }),
  ).rejects.toMatchObject({ code: "conflict" });
});

test("merge resolves open proposals for its source and target, and undo does not reopen them", async () => {
  const root = isolatedTestRoot("agent-proposal-merge-resolution");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const source = (await service.createTag({ name: "Source Tag" })).tag;
  const target = (await service.createTag({ name: "Target Tag" })).tag;
  const taskId = await runningDiscoveryTask(service, "relations:merge-resolution");
  tick(nowRef);
  const proposedAt = nowRef.now;
  const outcome = await service.completeRelationsTask({
    taskId,
    proposals: [],
    tagOperations: [
      { kind: "delete-proposal", name: "source tag", reason: "low value" },
      { kind: "delete-proposal", name: "target tag", reason: "overlaps source" },
    ],
  });
  expect(
    outcome.tagOperations.map((op) => op.proposal?.resolvedAtMs),
  ).toEqual([null, null]);
  tick(nowRef);
  const mergedAt = nowRef.now;
  const merged = await service.mergeTags({
    sourceTagId: source.id,
    targetTagId: target.id,
  });
  let all = await service.listTagDeleteProposals({ openOnly: false });
  expect(all).toHaveLength(2);
  expect(all.map((row) => row.createdAtMs)).toEqual([proposedAt, proposedAt]);
  expect(all.every((row) => row.resolvedAtMs === mergedAt)).toBe(true);
  expect(await service.listTagDeleteProposals()).toEqual([]);

  const guardTaskId = await runningDiscoveryTask(
    service,
    "relations:merge-target-guard",
  );
  await expect(
    service.completeRelationsTask({
      taskId: guardTaskId,
      proposals: [],
      tagOperations: [
        { kind: "delete-proposal", name: "target tag", reason: "unused" },
      ],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect((await service.getTask(guardTaskId)).state).toBe("running");
  expect(
    await service.listTagDeleteProposals({ openOnly: false }),
  ).toHaveLength(2);

  await service.undoTagMerge({ mergeId: merged.merge.id });
  all = await service.listTagDeleteProposals({ openOnly: false });
  expect(all).toHaveLength(2);
  expect(all.every((row) => row.resolvedAtMs === mergedAt)).toBe(true);
  expect(await service.listTagDeleteProposals()).toEqual([]);
});

test("a direct delete resolves its open proposal", async () => {
  const root = isolatedTestRoot("agent-proposal-direct-delete");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const tag = (await service.createTag({ name: "Direct Tag" })).tag;
  await service.assignTag({ tagId: tag.id, resourceId: ITEM_A });
  const taskId = await runningDiscoveryTask(service, "relations:direct-delete");
  const outcome = await service.completeRelationsTask({
    taskId,
    proposals: [],
    tagOperations: [
      { kind: "delete-proposal", name: "direct tag", reason: "generic" },
    ],
  });
  const proposal = outcome.tagOperations[0].proposal;
  if (!proposal) throw new Error("delete proposal is missing");
  expect(await service.listTagDeleteProposals()).toHaveLength(1);

  tick(nowRef);
  const deletedAt = nowRef.now;
  await service.deleteTag({ tagId: tag.id, confirmed: true });
  expect(await service.listTags()).toEqual([]);
  expect(await service.listTagAssignments({ resourceId: ITEM_A })).toEqual([]);
  expect(await service.listTagDeleteProposals()).toEqual([]);
  const all = await service.listTagDeleteProposals({ openOnly: false });
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({ id: proposal.id, resolvedAtMs: deletedAt });
  expect((await service.readerSnapshot(ITEM_A)).blocks.length).toBeGreaterThan(0);
});

test("replay keeps two same-timestamp assignments attached to their own tags", async () => {
  const root = isolatedTestRoot("agent-replay-same-timestamp-assign");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const left = (await service.createTag({ name: "Left Tag" })).tag;
  const right = (await service.createTag({ name: "Right Tag" })).tag;
  const taskId = await runningDiscoveryTask(service, "relations:same-stamp");
  tick(nowRef);
  const input: CompleteRelationsTaskInput = {
    taskId,
    proposals: [],
    tagOperations: [
      { kind: "assign", name: "left tag", resourceId: ITEM_B, reason: "left" },
      { kind: "assign", name: "right tag", resourceId: ITEM_B, reason: "right" },
    ],
  };
  const outcome = await service.completeRelationsTask(input);
  expect(outcome.tagOperations.map((op) => op.assignment?.tagId)).toEqual([
    left.id,
    right.id,
  ]);
  const rows = (await storedState(root)).tagAssignments.filter(
    (row) => row.taskId === taskId,
  );
  expect(rows).toHaveLength(2);
  expect(new Set(rows.map((row) => row.createdAtMs)).size).toBe(1);

  const replay = await service.completeRelationsTask(input);
  expect(replay.tagOperations.map((op) => op.tag?.id)).toEqual([
    left.id,
    right.id,
  ]);
  expect(replay.tagOperations.map((op) => op.assignment?.tagId)).toEqual([
    left.id,
    right.id,
  ]);
  expect(replay.tagOperations.every((op) => op.changed === false)).toBe(true);
});

test("replay after confirmation returns the resolved proposal and omits deleted artifacts", async () => {
  const root = isolatedTestRoot("agent-replay-after-confirm");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const tag = (await service.createTag({ name: "Gone Tag" })).tag;
  await service.assignTag({ tagId: tag.id, resourceId: ITEM_A });
  const taskId = await runningDiscoveryTask(service, "relations:replay-confirm");
  const input: CompleteRelationsTaskInput = {
    taskId,
    proposals: [],
    tagOperations: [
      { kind: "assign", name: "gone tag", resourceId: ITEM_A, reason: "still here" },
      { kind: "delete-proposal", name: "gone tag", reason: "no longer useful" },
    ],
  };
  const outcome = await service.completeRelationsTask(input);
  const proposal = outcome.tagOperations[1].proposal;
  if (!proposal) throw new Error("delete proposal is missing");
  tick(nowRef);
  const confirmedAt = nowRef.now;
  await service.confirmTagDeleteProposal({ proposalId: proposal.id });
  const before = await storedState(root);

  const replay = await service.completeRelationsTask(input);
  expect(replay.task.state).toBe("succeeded");
  expect(replay.tagOperations[0]).toMatchObject({
    kind: "assign",
    changed: false,
  });
  expect(replay.tagOperations[0].tag).toBeUndefined();
  expect(replay.tagOperations[0].assignment).toBeUndefined();
  expect(replay.tagOperations[1].tag).toBeUndefined();
  expect(replay.tagOperations[1].proposal).toMatchObject({
    id: proposal.id,
    tagName: "gone tag",
    resolvedAtMs: confirmedAt,
  });
  const after = await storedState(root);
  expect(after.generation).toBe(before.generation);
});

test("merge replay uses stored endpoint names after later lifecycle changes", async () => {
  const root = isolatedTestRoot("agent-replay-merge-provenance");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const source = (await service.createTag({ name: "Ferry Source" })).tag;
  const target = (await service.createTag({ name: "Harbor Target" })).tag;
  const taskId = await runningDiscoveryTask(service, "relations:merge-replay");
  tick(nowRef);
  const input: CompleteRelationsTaskInput = {
    taskId,
    proposals: [],
    tagOperations: [
      {
        kind: "merge",
        source: "ferry source",
        target: "harbor target",
        reason: "same line",
      },
    ],
  };
  const outcome = await service.completeRelationsTask(input);
  const merge = outcome.tagOperations[0].merge;
  if (!merge) throw new Error("merge outcome is missing");
  await service.undoTagMerge({ mergeId: merge.id });
  tick(nowRef);
  await service.renameTag({ tagId: target.id, name: "Port Target" });
  await service.deleteTag({ tagId: source.id, confirmed: true });
  expect((await service.listTags()).map((tag) => tag.name)).toEqual([
    "port target",
  ]);

  const replay = await service.completeRelationsTask(input);
  expect(replay.tagOperations[0].changed).toBe(false);
  expect(replay.tagOperations[0].merge).toMatchObject({
    id: merge.id,
    sourceName: "ferry source",
    targetName: "harbor target",
  });
  expect(replay.tagOperations[0].merge?.undoneAtMs).not.toBeNull();
});

test("assign replay never substitutes another row when merged into a target that has a manual assignment", async () => {
  const root = isolatedTestRoot("agent-replay-assign-no-substitute");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const source = (await service.createTag({ name: "Merge Source" })).tag;
  const target = (await service.createTag({ name: "Merge Target" })).tag;
  const manual = (
    await service.assignTag({ tagId: target.id, resourceId: ITEM_A })
  ).assignment;
  const taskId = await runningDiscoveryTask(service, "relations:assign-sub");
  tick(nowRef);
  const input: CompleteRelationsTaskInput = {
    taskId,
    proposals: [],
    tagOperations: [
      {
        kind: "assign",
        name: "merge source",
        resourceId: ITEM_A,
        reason: "from agent",
      },
    ],
  };
  const first = await service.completeRelationsTask(input);
  const agentRow = first.tagOperations[0].assignment;
  if (!agentRow) throw new Error("agent assignment is missing");
  expect(agentRow.taskId).toBe(taskId);

  tick(nowRef);
  await service.mergeTags({ sourceTagId: source.id, targetTagId: target.id });
  const replay = await service.completeRelationsTask(input);
  expect(replay.tagOperations[0].assignment?.id).toBe(agentRow.id);
  expect(replay.tagOperations[0].assignment?.id).not.toBe(manual.id);

  await service.unassignTag({ assignmentId: agentRow.id });
  const replayAfterRemoval = await service.completeRelationsTask(input);
  expect(replayAfterRemoval.tagOperations[0].assignment).toBeUndefined();
});

test("replay resolves merge and delete proposals that were applied through aliases", async () => {
  const root = isolatedTestRoot("agent-replay-alias-apply");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const source = (await service.createTag({ name: "Old Source" })).tag;
  await service.renameTag({ tagId: source.id, name: "Canonical Source" });
  const target = (await service.createTag({ name: "Old Target" })).tag;
  await service.renameTag({ tagId: target.id, name: "Canonical Target" });
  const doomed = (await service.createTag({ name: "Old Doomed" })).tag;
  await service.renameTag({ tagId: doomed.id, name: "Canonical Doomed" });

  const taskId = await runningDiscoveryTask(service, "relations:alias-apply");
  tick(nowRef);
  const input: CompleteRelationsTaskInput = {
    taskId,
    proposals: [],
    tagOperations: [
      {
        kind: "merge",
        source: "old source",
        target: "old target",
        reason: "same topic",
      },
      {
        kind: "delete-proposal",
        name: "old doomed",
        reason: "too broad",
      },
    ],
  };
  const first = await service.completeRelationsTask(input);
  const merge = first.tagOperations[0].merge;
  const proposal = first.tagOperations[1].proposal;
  if (!merge || !proposal) throw new Error("expected merge and proposal");

  const replay = await service.completeRelationsTask(input);
  expect(replay.tagOperations[0].merge?.id).toBe(merge.id);
  expect(replay.tagOperations[1].proposal?.id).toBe(proposal.id);

  tick(nowRef);
  await service.undoTagMerge({ mergeId: merge.id });
  await service.deleteTag({ tagId: source.id, confirmed: true });
  await service.confirmTagDeleteProposal({ proposalId: proposal.id });

  const replayAfterDeletes = await service.completeRelationsTask(input);
  expect(replayAfterDeletes.tagOperations[0].merge?.id).toBe(merge.id);
  expect(replayAfterDeletes.tagOperations[1].proposal?.id).toBe(proposal.id);
  expect(replayAfterDeletes.tagOperations[1].proposal?.resolvedAtMs).not.toBeNull();
});

test("replay never substitutes recycled merge or create records from a later task", async () => {
  const root = isolatedTestRoot("agent-replay-recycled-names");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const source = (await service.createTag({ name: "Recycled Source" })).tag;
  const target = (await service.createTag({ name: "Recycled Target" })).tag;

  const task1 = await runningDiscoveryTask(service, "relations:recycle-1");
  tick(nowRef);
  const input1: CompleteRelationsTaskInput = {
    taskId: task1,
    proposals: [],
    tagOperations: [
      { kind: "create", name: "recycled fresh", reason: "topic" },
      {
        kind: "merge",
        source: "recycled source",
        target: "recycled target",
        reason: "duplicate",
      },
    ],
  };
  const first = await service.completeRelationsTask(input1);
  const firstTag = first.tagOperations[0].tag;
  const firstMerge = first.tagOperations[1].merge;
  if (!firstTag || !firstMerge) throw new Error("expected first tag and merge");

  tick(nowRef);
  await service.deleteTag({ tagId: firstTag.id, confirmed: true });
  await service.undoTagMerge({ mergeId: firstMerge.id });

  const task2 = await runningDiscoveryTask(service, "relations:recycle-2");
  tick(nowRef);
  const second = await service.completeRelationsTask({
    taskId: task2,
    proposals: [],
    tagOperations: [
      { kind: "create", name: "recycled fresh", reason: "topic again" },
      {
        kind: "merge",
        source: "recycled source",
        target: "recycled target",
        reason: "duplicate again",
      },
    ],
  });
  expect(second.tagOperations[0].tag?.id).not.toBe(firstTag.id);
  expect(second.tagOperations[1].merge?.id).not.toBe(firstMerge.id);

  const replay1 = await service.completeRelationsTask(input1);
  expect(replay1.tagOperations[0].tag).toBeUndefined();
  expect(replay1.tagOperations[1].merge?.id).toBe(firstMerge.id);
});

test("merge replay accepts one unambiguous pre-upgrade row without taskId", async () => {
  const root = isolatedTestRoot("agent-replay-legacy-merge");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const source = (await service.createTag({ name: "Legacy Source" })).tag;
  const target = (await service.createTag({ name: "Legacy Target" })).tag;
  const taskId = await runningDiscoveryTask(service, "relations:legacy-merge");
  tick(nowRef);
  const input: CompleteRelationsTaskInput = {
    taskId,
    proposals: [],
    tagOperations: [
      {
        kind: "merge",
        source: "legacy source",
        target: "legacy target",
        reason: "duplicate",
      },
    ],
  };
  const first = await service.completeRelationsTask(input);
  const merge = first.tagOperations[0].merge;
  if (!merge) throw new Error("merge outcome is missing");
  const legacyStore = new GenerationStore(root);
  await legacyStore.open();
  await legacyStore.transact((draft) => {
    const row = draft.tagMerges.find((candidate) => candidate.id === merge.id);
    if (!row) throw new Error("stored merge is missing");
    delete row.taskId;
  });

  const reopened = new ReaderService({ nowMs: () => nowRef.now });
  await reopened.open(root);
  const replay = await reopened.completeRelationsTask(input);
  expect(replay.tagOperations[0].merge?.id).toBe(merge.id);
  expect(replay.tagOperations[0].changed).toBe(false);
});

test("create replay returns a pre-existing tag owned by another task", async () => {
  const root = isolatedTestRoot("agent-replay-create-existing");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const task1 = await runningDiscoveryTask(service, "relations:create-existing-1");
  tick(nowRef);
  const first = await service.completeRelationsTask({
    taskId: task1,
    proposals: [],
    tagOperations: [{ kind: "create", name: "shared topic", reason: "topic" }],
  });
  const tag = first.tagOperations[0].tag;
  if (!tag) throw new Error("created tag is missing");

  const task2 = await runningDiscoveryTask(service, "relations:create-existing-2");
  tick(nowRef);
  const input: CompleteRelationsTaskInput = {
    taskId: task2,
    proposals: [],
    tagOperations: [{ kind: "create", name: "shared topic", reason: "topic" }],
  };
  const completed = await service.completeRelationsTask(input);
  expect(completed.tagOperations[0].tag?.id).toBe(tag.id);
  const replay = await service.completeRelationsTask(input);
  expect(replay.tagOperations[0].tag?.id).toBe(tag.id);
  expect(replay.tagOperations[0].changed).toBe(false);
});

test("assign replay omits a removed assignment and its recycled tag", async () => {
  const root = isolatedTestRoot("agent-replay-assign-removed");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeededPair(root, nowRef);
  const tag = (await service.createTag({ name: "Removed Topic" })).tag;
  const taskId = await runningDiscoveryTask(service, "relations:assign-removed");
  tick(nowRef);
  const input: CompleteRelationsTaskInput = {
    taskId,
    proposals: [],
    tagOperations: [
      {
        kind: "assign",
        name: "removed topic",
        resourceId: ITEM_A,
        reason: "topic",
      },
    ],
  };
  const first = await service.completeRelationsTask(input);
  const assignment = first.tagOperations[0].assignment;
  if (!assignment) throw new Error("assignment is missing");
  await service.unassignTag({ assignmentId: assignment.id });
  await service.deleteTag({ tagId: tag.id, confirmed: true });
  await service.createTag({ name: "Removed Topic" });

  const replay = await service.completeRelationsTask(input);
  expect(replay.tagOperations[0].assignment).toBeUndefined();
  expect(replay.tagOperations[0].tag).toBeUndefined();
});

test("submit reuses an equivalent active or succeeded task and conflicts on changed identity", async () => {
  const root = isolatedTestRoot("agent-submit");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);

  const created = await service.submitTask(submitInput());
  expect(created.created).toBe(true);
  expect(created.task.id.startsWith("tk_")).toBe(true);
  expect(created.task).toMatchObject({
    kind: "summarize",
    state: "queued",
    agentId: "pi",
    provider: "magpie",
    modelId: "test-model",
    language: "en",
    idempotencyKey: "summary:agent-1",
    contentId: ITEM_A,
    parentTaskId: "",
    resultResourceId: "",
    attempts: 1,
    errorCode: "",
    startedAtMs: null,
    firstResultAtMs: null,
    completedAtMs: null,
  });
  expect(created.task.createdAtMs).toBe(nowRef.now);

  const generationAfterCreate = (await storedState(root)).generation;
  tick(nowRef);
  const reused = await service.submitTask(submitInput());
  expect(reused.created).toBe(false);
  expect(reused.task.id).toBe(created.task.id);
  expect((await storedState(root)).generation).toBe(generationAfterCreate);
  expect((await storedState(root)).agentTasks).toHaveLength(1);

  await expect(
    service.submitTask(submitInput({ modelId: "other-model" })),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.submitTask(submitInput({ contentId: "ci_unknown00000000000001" })),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    service.submitTask(submitInput({ kind: "chat" } as Partial<SubmitTaskInput>)),
  ).rejects.toMatchObject({ code: "conflict" });
  expect((await storedState(root)).agentTasks).toHaveLength(1);
  expect((await storedState(root)).generation).toBe(generationAfterCreate);

  await expect(
    service.submitTask(submitInput({ agentId: "  " })),
  ).rejects.toMatchObject({ code: "invalid" });
});

test("stream stamps first result once, invalid citations fail closed, and completion stores exact ranges", async () => {
  const root = isolatedTestRoot("agent-summary");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);

  const submitted = await service.submitTask(submitInput());
  tick(nowRef);
  const started = await service.startTask({ taskId: submitted.task.id });
  expect(started.state).toBe("running");
  expect(started.startedAtMs).toBe(nowRef.now);

  tick(nowRef);
  const firstStreamAt = nowRef.now;
  const streamed = await service.streamTaskText({
    taskId: submitted.task.id,
    text: "Alpha agent",
  });
  expect(streamed.state).toBe("running");
  expect(streamed.firstResultAtMs).toBe(firstStreamAt);

  const generationAfterFirstStream = (await storedState(root)).generation;
  tick(nowRef);
  const streamedAgain = await service.streamTaskText({
    taskId: submitted.task.id,
    text: " marker",
  });
  expect(streamedAgain.firstResultAtMs).toBe(firstStreamAt);
  expect((await storedState(root)).generation).toBe(generationAfterFirstStream);
  expect((await storedState(root)).summaries).toHaveLength(0);

  tick(nowRef);
  const wrongQuote = { ...citation("gamma delta"), quote: "gamma DELTA" };
  await expect(
    service.completeSummaryTask({
      taskId: submitted.task.id,
      claims: [{ text: "Gamma claim", citations: [wrongQuote] }],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  const afterBad = await storedState(root);
  expect(afterBad.summaries).toHaveLength(0);
  expect(afterBad.summaryClaims).toHaveLength(0);
  expect(afterBad.summaryCitations).toHaveLength(0);
  expect(afterBad.agentTasks[0].state).toBe("running");
  expect(afterBad.generation).toBe(generationAfterFirstStream);

  tick(nowRef);
  const completedAt = nowRef.now;
  const outcome = await service.completeSummaryTask({
    taskId: submitted.task.id,
    partial: true,
    coverage: "first half",
    claims: [
      { text: "Alpha starts the piece", citations: [citation("Alpha agent marker")] },
      { text: "Gamma carries the citation", citations: [citation("gamma delta citation")] },
    ],
  });
  expect(outcome.task.state).toBe("succeeded");
  expect(outcome.task.completedAtMs).toBe(completedAt);
  expect(outcome.task.resultResourceId).toBe(outcome.summary.resourceId);
  expect(outcome.summary.resourceId.startsWith("rs_")).toBe(true);
  expect(outcome.summary).toMatchObject({
    contentId: ITEM_A,
    taskId: submitted.task.id,
    version: 1,
    agentId: "pi",
    modelId: "test-model",
    language: "en",
    partial: true,
    coverage: "first half",
    createdAtMs: completedAt,
  });
  expect(outcome.summary.claims).toHaveLength(2);
  expect(outcome.summary.claims[0]).toMatchObject({ ordinal: 0, text: "Alpha starts the piece" });
  expect(outcome.summary.claims[0].citations).toEqual([{ ...citation("Alpha agent marker") }]);
  expect(outcome.summary.claims[1].citations).toEqual([
    { ...citation("gamma delta citation") },
  ]);

  const stored = await storedState(root);
  expect(stored.summaries).toHaveLength(1);
  expect(stored.summaryClaims).toHaveLength(2);
  expect(stored.summaryCitations).toHaveLength(2);
  expect(stored.summaryCitations[1]).toMatchObject({
    summaryResourceId: outcome.summary.resourceId,
    claimOrdinal: 1,
    ordinal: 0,
    ...citation("gamma delta citation"),
  });

  expect(await service.getSummary(outcome.summary.resourceId)).toEqual(outcome.summary);
  const listed = await service.listSummaries({ contentId: ITEM_A });
  expect(listed.map((row) => row.version)).toEqual([1]);
  expect((await service.getTask(submitted.task.id)).state).toBe("succeeded");

  await expect(
    service.startTask({ taskId: submitted.task.id }),
  ).rejects.toMatchObject({ code: "conflict" });
});

test("chat completion stores the assistant reply with sequence and task result", async () => {
  const root = isolatedTestRoot("agent-chat");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);

  async function ask(key: string, content: string): Promise<void> {
    tick(nowRef);
    const submitted = await service.submitTask(
      submitInput({ kind: "chat", idempotencyKey: key }),
    );
    tick(nowRef);
    await service.startTask({ taskId: submitted.task.id });
    tick(nowRef);
    await service.streamTaskText({ taskId: submitted.task.id, text: content.slice(0, 4) });
    tick(nowRef);
    const outcome = await service.completeChatTask({
      taskId: submitted.task.id,
      content,
      citations: [citation("citation target")],
    });
    expect(outcome.task.state).toBe("succeeded");
    expect(outcome.task.resultResourceId).toBe(outcome.message.id);
    expect(outcome.message.id.startsWith("msg_")).toBe(true);
    expect(outcome.message).toMatchObject({
      contentId: ITEM_A,
      taskId: submitted.task.id,
      role: "assistant",
      content,
      agentId: "pi",
      modelId: "test-model",
      language: "en",
    });
    expect(outcome.message.citations).toEqual([{ ...citation("citation target") }]);
  }

  await ask("chat:agent-1", "First answer");
  await ask("chat:agent-2", "Second answer");

  const messages = await service.listChatMessages({ contentId: ITEM_A });
  expect(messages.map((row) => row.sequence)).toEqual([1, 2]);
  expect(messages.map((row) => row.content)).toEqual(["First answer", "Second answer"]);

  const stored = await storedState(root);
  expect(stored.chatMessages).toHaveLength(2);
  expect(stored.chatCitations).toHaveLength(2);
  expect(stored.agentTasks.map((row) => row.state)).toEqual(["succeeded", "succeeded"]);

  const listed = await service.listTasks({ contentId: ITEM_A, kind: "chat", state: "succeeded" });
  expect(listed).toHaveLength(2);
  expect(listed[0].createdAtMs).toBeGreaterThan(listed[1].createdAtMs);
});

test("regeneration creates a linked task and a new summary version", async () => {
  const root = isolatedTestRoot("agent-regenerate");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);

  const first = await service.submitTask(submitInput());
  tick(nowRef);
  await service.startTask({ taskId: first.task.id });
  tick(nowRef);
  const firstOutcome = await service.completeSummaryTask({
    taskId: first.task.id,
    claims: [{ text: "First version claim", citations: [citation("Alpha agent marker")] }],
  });
  expect(firstOutcome.summary.version).toBe(1);

  tick(nowRef);
  const repeat = await service.submitTask(submitInput());
  expect(repeat.created).toBe(false);
  expect(repeat.task.id).toBe(first.task.id);

  tick(nowRef);
  const regenerated = await service.regenerateTask(submitInput());
  expect(regenerated.created).toBe(true);
  expect(regenerated.task.id).not.toBe(first.task.id);
  expect(regenerated.task.parentTaskId).toBe(first.task.id);
  expect(regenerated.task.state).toBe("queued");
  expect(regenerated.task.resultResourceId).toBe("");

  await expect(service.regenerateTask(submitInput())).rejects.toMatchObject({
    code: "conflict",
  });

  tick(nowRef);
  await service.startTask({ taskId: regenerated.task.id });
  tick(nowRef);
  const secondOutcome = await service.completeSummaryTask({
    taskId: regenerated.task.id,
    claims: [{ text: "Second version claim", citations: [citation("gamma delta")] }],
  });
  expect(secondOutcome.summary.version).toBe(2);
  expect(secondOutcome.summary.resourceId).not.toBe(firstOutcome.summary.resourceId);
  expect(secondOutcome.task.parentTaskId).toBe(first.task.id);

  const summaries = await service.listSummaries({ contentId: ITEM_A });
  expect(summaries.map((row) => row.version)).toEqual([2, 1]);

  tick(nowRef);
  const afterRegen = await service.submitTask(submitInput());
  expect(afterRegen.created).toBe(false);
  expect(afterRegen.task.id).toBe(regenerated.task.id);

  const stored = await storedState(root);
  expect(stored.agentTasks).toHaveLength(2);
  expect(stored.summaries).toHaveLength(2);
});

test("cancellation and failure write no artifact, and terminal transitions fail closed", async () => {
  const root = isolatedTestRoot("agent-cancel");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);

  const submitted = await service.submitTask(submitInput());
  await expect(
    service.streamTaskText({ taskId: submitted.task.id, text: "too soon" }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.completeSummaryTask({
      taskId: submitted.task.id,
      claims: [{ text: "Claim", citations: [citation("Alpha agent marker")] }],
    }),
  ).rejects.toMatchObject({ code: "conflict" });

  tick(nowRef);
  await service.startTask({ taskId: submitted.task.id });
  tick(nowRef);
  await service.streamTaskText({ taskId: submitted.task.id, text: "partial" });
  tick(nowRef);
  const cancelledAt = nowRef.now;
  const cancelled = await service.cancelTask({ taskId: submitted.task.id });
  expect(cancelled).toMatchObject({
    state: "cancelled",
    resultResourceId: "",
    errorCode: "",
    errorMessage: "",
    completedAtMs: cancelledAt,
  });

  let stored = await storedState(root);
  expect(stored.summaries).toHaveLength(0);
  expect(stored.agentTasks).toHaveLength(1);

  await expect(
    service.completeSummaryTask({
      taskId: submitted.task.id,
      claims: [{ text: "Claim", citations: [citation("Alpha agent marker")] }],
    }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(service.cancelTask({ taskId: submitted.task.id })).rejects.toMatchObject({
    code: "conflict",
  });
  await expect(
    service.failTask({ taskId: submitted.task.id, errorCode: "boom", errorMessage: "Boom" }),
  ).rejects.toMatchObject({ code: "conflict" });
  stored = await storedState(root);
  expect(stored.summaries).toHaveLength(0);
  expect(stored.agentTasks).toHaveLength(1);

  tick(nowRef);
  const retry = await service.submitTask(submitInput());
  expect(retry.created).toBe(true);
  expect(retry.task.parentTaskId).toBe(submitted.task.id);
  tick(nowRef);
  await service.startTask({ taskId: retry.task.id });
  tick(nowRef);
  const failed = await service.failTask({
    taskId: retry.task.id,
    errorCode: "model_mismatch",
    errorMessage: "the agent answered with another model",
  });
  expect(failed).toMatchObject({
    state: "failed",
    resultResourceId: "",
    errorCode: "model_mismatch",
    errorMessage: "the agent answered with another model",
  });
  stored = await storedState(root);
  expect(stored.summaries).toHaveLength(0);
  expect(stored.chatMessages).toHaveLength(0);
  expect(stored.agentTasks).toHaveLength(2);

  await expect(
    service.completeChatTask({ taskId: retry.task.id, content: "late answer" }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(service.getTask("tk_unknown0000000000001")).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(service.startTask({ taskId: "tk_unknown0000000000001" })).rejects.toMatchObject({
    code: "not_found",
  });
});

test("restart reconciles queued and running tasks once and preserves identity", async () => {
  const root = isolatedTestRoot("agent-restart");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);

  const queued = await service.submitTask(submitInput({ idempotencyKey: "summary:queued-1" }));
  tick(nowRef);
  const running = await service.submitTask(submitInput({ idempotencyKey: "summary:running-1" }));
  tick(nowRef);
  const startedAt = nowRef.now;
  await service.startTask({ taskId: running.task.id });
  tick(nowRef);
  const firstResultAt = nowRef.now;
  await service.streamTaskText({ taskId: running.task.id, text: "partial answer" });

  tick(nowRef, 60_000);
  const restarted = new ReaderService({ nowMs: () => nowRef.now });
  const report = await restarted.open(root);
  expect(report.generation).toBeGreaterThan(0);

  const queuedAfter = await restarted.getTask(queued.task.id);
  const runningAfter = await restarted.getTask(running.task.id);
  expect(queuedAfter).toMatchObject({
    id: queued.task.id,
    kind: "summarize",
    state: "failed",
    agentId: "pi",
    provider: "magpie",
    modelId: "test-model",
    language: "en",
    idempotencyKey: "summary:queued-1",
    contentId: ITEM_A,
    resultResourceId: "",
    errorCode: "interrupted",
    errorMessage: "the app stopped while the task was running",
    startedAtMs: null,
    firstResultAtMs: null,
    completedAtMs: nowRef.now,
  });
  expect(runningAfter).toMatchObject({
    id: running.task.id,
    state: "failed",
    errorCode: "interrupted",
    startedAtMs: startedAt,
    firstResultAtMs: firstResultAt,
    completedAtMs: nowRef.now,
  });

  let stored = await storedState(root);
  expect(stored.summaries).toHaveLength(0);
  const generationAfterReconcile = stored.generation;

  tick(nowRef, 60_000);
  const again = await restarted.reconcileTasks();
  expect(again.interrupted).toEqual([]);
  stored = await storedState(root);
  expect(stored.generation).toBe(generationAfterReconcile);

  const reopened = new ReaderService({ nowMs: () => nowRef.now });
  await reopened.open(root);
  stored = await storedState(root);
  expect(stored.generation).toBe(generationAfterReconcile);
  expect((await reopened.getTask(queued.task.id)).state).toBe("failed");
});

test("listTasks is bounded at 200 rows", async () => {
  const root = isolatedTestRoot("agent-bound");
  const nowRef = { now: 1_700_000_000_000 };
  await seed(root);
  const store = new GenerationStore(root);
  await store.open();
  const boundId = (index: number) => `tk_bound${String(index).padStart(20, "0")}`;
  await store.transact((draft) => {
    for (let index = 0; index < 205; index++) {
      draft.agentTasks.push({
        id: boundId(index),
        kind: "summarize",
        state: "failed",
        agentId: "pi",
        provider: "magpie",
        modelId: "test-model",
        language: "en",
        idempotencyKey: `bound:${index}`,
        contentId: ITEM_A,
        parentTaskId: "",
        resultResourceId: "",
        attempts: 1,
        errorCode: "boom",
        errorMessage: "Boom",
        createdAtMs: 1_700_000_000_000 + index,
        updatedAtMs: 1_700_000_000_000 + index,
        startedAtMs: null,
        firstResultAtMs: null,
        completedAtMs: 1_700_000_000_000 + index,
      });
    }
  });
  const service = new ReaderService({ nowMs: () => nowRef.now });
  await service.open(root);
  const listed = await service.listTasks({ contentId: ITEM_A });
  expect(listed).toHaveLength(200);
  expect(listed[0].id).toBe(boundId(204));
  expect(listed[199].id).toBe(boundId(5));
});

function validatorBase(): LibraryStateV1 {
  const state = emptyLibraryState();
  state.generation = 1;
  state.items.push(seededItem());
  const size = new TextEncoder().encode(TEXT_A).length;
  state.versions.push({
    id: VER_A,
    contentId: ITEM_A,
    ordinal: 1,
    state: "succeeded",
    originalHash: "a".repeat(64),
    originalSize: size,
    originalMediaType: "text/plain",
    normalizedHash: "a".repeat(64),
    normalizedSize: size,
    normalizedMediaType: "text/plain",
    parser: "seed",
    sanitizer: "seed",
    retrieval: "seed",
    aliases: [],
    createdAtMs: 1,
    finalizedAtMs: 1,
  });
  state.blocks.push({
    id: BLOCK_A,
    versionId: VER_A,
    contentId: ITEM_A,
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: runeCount(TEXT_A),
    page: 1,
    anchor: "seed-agent-block",
  });
  const alpha = citation("Alpha agent marker");
  const gamma = citation("gamma delta");
  state.agentTasks.push(
    {
      id: "tk_agenttask0000000000001",
      kind: "summarize",
      state: "succeeded",
      agentId: "pi",
      provider: "magpie",
      modelId: "test-model",
      language: "en",
      idempotencyKey: "summary:agent-1",
      contentId: ITEM_A,
      parentTaskId: "",
      resultResourceId: "rs_agentsummary000000001",
      attempts: 1,
      errorCode: "",
      errorMessage: "",
      createdAtMs: 10,
      updatedAtMs: 13,
      startedAtMs: 11,
      firstResultAtMs: 12,
      completedAtMs: 13,
    },
    {
      id: "tk_agenttask0000000000002",
      kind: "chat",
      state: "succeeded",
      agentId: "pi",
      provider: "magpie",
      modelId: "test-model",
      language: "en",
      idempotencyKey: "chat:agent-1",
      contentId: ITEM_A,
      parentTaskId: "",
      resultResourceId: "msg_agentanswer0000000002",
      attempts: 1,
      errorCode: "",
      errorMessage: "",
      createdAtMs: 20,
      updatedAtMs: 22,
      startedAtMs: 21,
      firstResultAtMs: null,
      completedAtMs: 22,
    },
  );
  state.summaries.push({
    resourceId: "rs_agentsummary000000001",
    contentId: ITEM_A,
    taskId: "tk_agenttask0000000000001",
    version: 1,
    agentId: "pi",
    modelId: "test-model",
    language: "en",
    partial: false,
    coverage: "full",
    createdAtMs: 13,
  });
  state.summaryClaims.push({
    summaryResourceId: "rs_agentsummary000000001",
    ordinal: 0,
    text: "Alpha claim",
  });
  state.summaryCitations.push({
    summaryResourceId: "rs_agentsummary000000001",
    claimOrdinal: 0,
    ordinal: 0,
    versionId: alpha.versionId,
    blockId: alpha.blockId,
    quote: alpha.quote,
    startRune: alpha.startRune,
    endRune: alpha.endRune,
    page: 1,
  });
  state.chatMessages.push(
    {
      id: "msg_agentquestion00000001",
      contentId: ITEM_A,
      taskId: "tk_agenttask0000000000002",
      role: "user",
      content: "What does gamma say?",
      agentId: "",
      modelId: "",
      language: "",
      sequence: 1,
      createdAtMs: 20,
    },
    {
      id: "msg_agentanswer0000000002",
      contentId: ITEM_A,
      taskId: "tk_agenttask0000000000002",
      role: "assistant",
      content: "Gamma delta is in the text.",
      agentId: "pi",
      modelId: "test-model",
      language: "en",
      sequence: 2,
      createdAtMs: 22,
    },
  );
  state.chatCitations.push({
    messageId: "msg_agentanswer0000000002",
    ordinal: 0,
    versionId: gamma.versionId,
    blockId: gamma.blockId,
    quote: gamma.quote,
    startRune: gamma.startRune,
    endRune: gamma.endRune,
    page: 1,
  });
  return state;
}

function cloneBase(): LibraryStateV1 {
  return JSON.parse(JSON.stringify(validatorBase())) as LibraryStateV1;
}

function captureError(fn: () => void): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the validator to throw");
}

test("validator accepts the valid agent state and rejects corrupt tasks and citations", () => {
  expect(() => validateLibraryState(validatorBase())).not.toThrow();

  const cases: [string, (state: LibraryStateV1) => void, string][] = [
    [
      "missing agentTasks collection",
      (state) => {
        (state as unknown as Record<string, unknown>).agentTasks = undefined;
      },
      "agentTasks is not an array",
    ],
    [
      "missing chatCitations collection",
      (state) => {
        (state as unknown as Record<string, unknown>).chatCitations = undefined;
      },
      "chatCitations is not an array",
    ],
    [
      "unknown task state",
      (state) => {
        (state.agentTasks[0] as unknown as { state: string }).state = "archived";
      },
      "state archived is invalid",
    ],
    [
      "unknown task kind",
      (state) => {
        (state.agentTasks[0] as unknown as { kind: string }).kind = "translate";
      },
      "kind translate is invalid",
    ],
    [
      "succeeded task with a stale error",
      (state) => {
        state.agentTasks[0].errorCode = "boom";
      },
      "stale error",
    ],
    [
      "task result points at a missing summary",
      (state) => {
        state.agentTasks[0].resultResourceId = "rs_missing0000000000001";
      },
      "did not succeed with this summary as its result",
    ],
    [
      "cancelled task carries a result",
      (state) => {
        state.agentTasks.push({
          ...state.agentTasks[0],
          id: "tk_agenttask0000000000003",
          state: "cancelled",
          idempotencyKey: "summary:cancelled-1",
          resultResourceId: "rs_agentsummary000000001",
          errorCode: "",
          errorMessage: "",
          createdAtMs: 30,
          updatedAtMs: 32,
          startedAtMs: 31,
          firstResultAtMs: null,
          completedAtMs: 32,
        });
      },
      "carries a result",
    ],
    [
      "parent task is missing",
      (state) => {
        state.agentTasks.push({
          ...state.agentTasks[0],
          id: "tk_agenttask0000000000003",
          state: "queued",
          idempotencyKey: "summary:retry-1",
          parentTaskId: "tk_missing0000000000001",
          resultResourceId: "",
          startedAtMs: null,
          firstResultAtMs: null,
          completedAtMs: null,
          createdAtMs: 30,
          updatedAtMs: 30,
        });
      },
      "references missing parent",
    ],
    [
      "two active tasks share a key",
      (state) => {
        for (const id of ["tk_agenttask0000000000003", "tk_agenttask0000000000004"]) {
          state.agentTasks.push({
            ...state.agentTasks[1],
            id,
            state: "queued",
            resultResourceId: "",
            startedAtMs: null,
            firstResultAtMs: null,
            completedAtMs: null,
            createdAtMs: 30,
            updatedAtMs: 30,
          });
        }
      },
      "multiple active agent tasks share idempotency key",
    ],
    [
      "summary task is missing",
      (state) => {
        state.summaries[0].taskId = "tk_missing0000000000001";
      },
      "references missing task",
    ],
    [
      "summary identity differs from its task",
      (state) => {
        state.summaries[0].modelId = "other-model";
      },
      "identity does not match its task",
    ],
    [
      "summary has no claims",
      (state) => {
        state.summaryClaims = [];
      },
      "has no claims",
    ],
    [
      "claim text is empty",
      (state) => {
        state.summaryClaims[0].text = " ";
      },
      "text is empty",
    ],
    [
      "claim has no citations",
      (state) => {
        state.summaryCitations = [];
      },
      "has no citations",
    ],
    [
      "citation range outside its block",
      (state) => {
        state.summaryCitations[0].endRune = runeCount(TEXT_A) + 1;
      },
      "range is outside its block",
    ],
    [
      "citation quote length differs from its range",
      (state) => {
        state.summaryCitations[0].quote = "Alpha";
      },
      "quote does not match its range",
    ],
    [
      "citation page differs from its block",
      (state) => {
        state.summaryCitations[0].page = 2;
      },
      "does not match block page",
    ],
    [
      "citation block is missing",
      (state) => {
        state.summaryCitations[0].blockId = "tb_missing0000000000001";
      },
      "references missing block",
    ],
    [
      "assistant reply belongs to a failed task",
      (state) => {
        state.agentTasks[1].state = "failed";
        state.agentTasks[1].errorCode = "boom";
        state.agentTasks[1].errorMessage = "Boom";
        state.agentTasks[1].resultResourceId = "";
      },
      "belongs to a non-succeeded task",
    ],
    [
      "user turn carries a citation",
      (state) => {
        state.chatCitations.push({ ...state.chatCitations[0], messageId: "msg_agentquestion00000001" });
      },
      "belongs to a user turn",
    ],
    [
      "duplicate chat sequence",
      (state) => {
        state.chatMessages[0].sequence = 2;
      },
      "duplicate chat sequence",
    ],
    [
      "chat result points at a missing message",
      (state) => {
        state.agentTasks[1].resultResourceId = "msg_missing0000000000001";
      },
      "result references missing chat message",
    ],
  ];

  for (const [name, mutate, message] of cases) {
    const bad = cloneBase();
    mutate(bad);
    const error = captureError(() => validateLibraryState(bad));
    expect(error instanceof CoreError).toBe(true);
    expect((error as CoreError).code).toBe("store");
    expect((error as Error).message).toContain(message);
    expect(name.length).toBeGreaterThan(0);
  }
});
