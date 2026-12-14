import { expect, test } from "nsh/test";
import { ReaderService } from "./service";
import { GenerationStore, validateLibraryState } from "./store";
import { isolatedTestRoot } from "./test-fixtures";
import {
  CoreError,
  emptyLibraryState,
  type ContentItem,
  type LibraryStateV1,
} from "./types";

function seededItem(id: string, acquiredAtMs: number): ContentItem {
  return {
    id,
    title: `Seeded ${id}`,
    author: "",
    source: "",
    canonicalUrl: `https://example.com/${id}`,
    contentType: "blog",
    currentVersionId: "",
    readingState: "unread",
    completionKind: "",
    progressBps: 0,
    acquiredAtMs,
    updatedAtMs: acquiredAtMs,
    lastOpenedAtMs: null,
    completedAtMs: null,
    archivedAtMs: null,
    shortlistedAtMs: null,
    triagedAtMs: null,
    plannedForMs: null,
  };
}

async function seedItems(
  root: string,
  itemIds: readonly string[],
): Promise<void> {
  const store = new GenerationStore(root);
  await store.open();
  await store.transact((draft) => {
    for (const [index, id] of itemIds.entries()) {
      draft.items.push(seededItem(id, 1_700_000_000_000 + index * 1000));
    }
  });
}

async function storedState(root: string): Promise<LibraryStateV1> {
  const store = new GenerationStore(root);
  await store.open();
  return store.state;
}

function makeService(root: string, nowRef: { now: number }): ReaderService {
  const service = new ReaderService({ nowMs: () => nowRef.now });
  return service;
}

async function openSeeded(
  root: string,
  nowRef: { now: number },
  itemIds: readonly string[] = [],
): Promise<ReaderService> {
  if (itemIds.length > 0) await seedItems(root, itemIds);
  const service = makeService(root, nowRef);
  await service.open(root);
  return service;
}

const ITEM1 = "ci_tagitem00000000000001";
const ITEM2 = "ci_tagitem00000000000002";
const ITEM3 = "ci_tagitem00000000000003";
const UNKNOWN_TAG = "tg_unknown0000000000000001";
const UNKNOWN_MERGE = "tm_unknown0000000000000001";

test("create normalizes names, returns the existing active tag on duplicate, and rejects bad names", async () => {
  const root = isolatedTestRoot("tags-create");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);

  const created = await service.createTag({ name: "  Reading   Notes " });
  expect(created.created).toBe(true);
  expect(created.tag.name).toBe("reading notes");
  expect(created.tag.id.startsWith("tg_")).toBe(true);
  expect(created.tag.mergedInto).toBe("");
  expect(created.tag.mergedAtMs).toBeNull();
  expect(created.tag.origin).toBe("human");

  let stored = await storedState(root);
  expect(stored.tags.length).toBe(1);
  expect(stored.tagAuditRows.length).toBe(1);
  expect(stored.tagAuditRows[0]).toMatchObject({
    tagId: created.tag.id,
    action: "create",
    origin: "human",
    before: "",
    after: "reading notes",
    createdAtMs: nowRef.now,
  });

  const generationBeforeDuplicate = stored.generation;
  const duplicate = await service.createTag({ name: "READING\tNOTES" });
  expect(duplicate.created).toBe(false);
  expect(duplicate.tag.id).toBe(created.tag.id);
  stored = await storedState(root);
  expect(stored.generation).toBe(generationBeforeDuplicate);
  expect(stored.tags.length).toBe(1);
  expect(stored.tagAuditRows.length).toBe(1);

  await expect(service.createTag({ name: "   " })).rejects.toMatchObject({
    code: "invalid",
  });
  await expect(
    service.createTag({ name: "x".repeat(65) }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.createTag({ name: "tag", origin: "bot" as never }),
  ).rejects.toMatchObject({ code: "invalid" });

  const sixtyFourRunes = await service.createTag({
    name: "🙂".repeat(64),
    origin: "agent",
  });
  expect(sixtyFourRunes.created).toBe(true);
  expect(sixtyFourRunes.tag.origin).toBe("agent");
  expect([...sixtyFourRunes.tag.name].length).toBe(64);
  await expect(
    service.createTag({ name: "🙂".repeat(65) }),
  ).rejects.toMatchObject({ code: "invalid" });

  const reopened = makeService(root, nowRef);
  await reopened.open(root);
  expect((await reopened.listTags()).map((tag) => tag.name)).toEqual([
    "reading notes",
    "🙂".repeat(64),
  ]);
  expect((await reopened.getTagByName(" Reading   Notes"))?.id).toBe(
    created.tag.id,
  );
  expect(await reopened.getTagByName("no such tag")).toBeNull();
});

test("rename writes an audit row and alias, rejects collisions, and can rename back", async () => {
  const root = isolatedTestRoot("tags-rename");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);
  const tag = (await service.createTag({ name: "Reading Notes" })).tag;
  const other = (await service.createTag({ name: "Other" })).tag;

  nowRef.now += 1000;
  const renamed = await service.renameTag({
    tagId: tag.id,
    name: "Notes",
    origin: "human",
  });
  expect(renamed.name).toBe("notes");

  let stored = await storedState(root);
  expect(stored.tagAliases).toEqual([
    {
      name: "reading notes",
      tagId: tag.id,
      origin: "human",
      mergeId: "",
      originTagId: "",
      createdAtMs: nowRef.now,
    },
  ]);
  expect(stored.tagAuditRows).toHaveLength(3);
  expect(stored.tagAuditRows[2]).toMatchObject({
    tagId: tag.id,
    action: "rename",
    before: "reading notes",
    after: "notes",
  });

  const generationBeforeNoop = stored.generation;
  const noop = await service.renameTag({ tagId: tag.id, name: " NOTES " });
  expect(noop.name).toBe("notes");
  stored = await storedState(root);
  expect(stored.generation).toBe(generationBeforeNoop);
  expect(stored.tagAuditRows).toHaveLength(3);

  await expect(
    service.renameTag({ tagId: other.id, name: "Notes" }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.renameTag({ tagId: other.id, name: "reading notes" }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.renameTag({ tagId: UNKNOWN_TAG, name: "Ghost" }),
  ).rejects.toMatchObject({ code: "not_found" });
  stored = await storedState(root);
  expect(stored.generation).toBe(generationBeforeNoop);
  expect(stored.tagAuditRows).toHaveLength(3);

  nowRef.now += 1000;
  const backAgain = await service.renameTag({
    tagId: tag.id,
    name: "Reading Notes",
  });
  expect(backAgain.name).toBe("reading notes");
  stored = await storedState(root);
  expect(stored.tagAliases.map((alias) => alias.name)).toEqual(["notes"]);
  expect(stored.tagAuditRows[3]).toMatchObject({
    action: "rename",
    before: "notes",
    after: "reading notes",
  });
});

test("assign is idempotent per tag and resource and keeps the first provenance", async () => {
  const root = isolatedTestRoot("tags-assign");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef, [ITEM1, ITEM2]);
  const tag = (await service.createTag({ name: "Go" })).tag;

  const first = await service.assignTag({ tagId: tag.id, resourceId: ITEM1 });
  expect(first.created).toBe(true);
  expect(first.assignment.id.startsWith("ta_")).toBe(true);
  expect(first.assignment.origin).toBe("human");
  expect(first.assignment.mergeId).toBe("");
  expect(first.assignment.mergeRole).toBe("");

  let stored = await storedState(root);
  expect(stored.tagAuditRows).toHaveLength(2);
  expect(stored.tagAuditRows[1]).toMatchObject({
    action: "assign",
    after: ITEM1,
    before: "",
  });

  const generationBeforeRepeat = stored.generation;
  nowRef.now += 1000;
  const repeat = await service.assignTag({
    tagId: tag.id,
    resourceId: ITEM1,
    origin: "agent",
    reason: "same topic",
    taskId: "tk_agent00000000000001",
  });
  expect(repeat.created).toBe(false);
  expect(repeat.assignment.id).toBe(first.assignment.id);
  expect(repeat.assignment.origin).toBe("human");
  expect(repeat.assignment.reason).toBe("");
  expect(repeat.assignment.taskId).toBe("");
  stored = await storedState(root);
  expect(stored.generation).toBe(generationBeforeRepeat);
  expect(stored.tagAssignments.length).toBe(1);
  expect(stored.tagAuditRows.length).toBe(2);

  nowRef.now += 1000;
  const agentSourced = await service.assignTag({
    tagId: tag.id,
    resourceId: ITEM2,
    origin: "agent",
    reason: "same topic",
    taskId: "tk_agent00000000000001",
  });
  expect(agentSourced.created).toBe(true);
  expect(agentSourced.assignment).toMatchObject({
    origin: "agent",
    reason: "same topic",
    taskId: "tk_agent00000000000001",
  });

  const listed = await service.listTagAssignments({ tagId: tag.id });
  expect(listed.map((row) => row.resourceId)).toEqual([ITEM2, ITEM1]);
  expect(
    (await service.listTagAssignments({ resourceId: ITEM1 })).map(
      (row) => row.id,
    ),
  ).toEqual([first.assignment.id]);

  await expect(
    service.assignTag({ tagId: UNKNOWN_TAG, resourceId: ITEM1 }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    service.assignTag({
      tagId: tag.id,
      resourceId: "rs_unknown00000000000001",
    }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    service.assignTag({
      tagId: tag.id,
      resourceId: ITEM1,
      origin: "bot" as never,
    }),
  ).rejects.toMatchObject({ code: "invalid" });

  await service.unassignTag({ assignmentId: first.assignment.id });
  stored = await storedState(root);
  expect(stored.tagAssignments.map((row) => row.id)).toEqual([
    agentSourced.assignment.id,
  ]);
  expect(stored.tagAuditRows.at(-1)).toMatchObject({
    action: "unassign",
    tagId: tag.id,
    before: ITEM1,
    after: "",
  });
  await expect(
    service.unassignTag({ assignmentId: first.assignment.id }),
  ).rejects.toMatchObject({ code: "not_found" });
});

test("merge moves and duplicates assignments, repeats as a no-op, and undo restores without resurrecting removals", async () => {
  const root = isolatedTestRoot("tags-merge-undo");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef, [ITEM1, ITEM2, ITEM3]);
  const goTag = (await service.createTag({ name: "Go" })).tag;
  const golang = (await service.createTag({ name: "Golang" })).tag;
  await service.assignTag({ tagId: goTag.id, resourceId: ITEM1 });
  await service.assignTag({ tagId: goTag.id, resourceId: ITEM2 });
  await service.assignTag({ tagId: golang.id, resourceId: ITEM2 });

  nowRef.now += 1000;
  const merged = await service.mergeTags({
    sourceTagId: goTag.id,
    targetTagId: golang.id,
    origin: "agent",
  });
  expect(merged.changed).toBe(true);
  expect(merged.merge).toMatchObject({
    sourceTagId: goTag.id,
    targetTagId: golang.id,
    sourceName: "go",
    targetName: "golang",
    origin: "agent",
    moved: 1,
    duplicate: 1,
    undoneAtMs: null,
    supersededAtMs: null,
  });
  expect(merged.merge.id.startsWith("tm_")).toBe(true);

  let stored = await storedState(root);
  const sourceAfterMerge = stored.tags.find((tag) => tag.id === goTag.id);
  expect(sourceAfterMerge?.mergedInto).toBe(golang.id);
  expect(sourceAfterMerge?.mergedAtMs).toBe(nowRef.now);
  expect(
    stored.tagAliases.filter((alias) => alias.tagId === golang.id),
  ).toEqual([
    {
      name: "go",
      tagId: golang.id,
      origin: "agent",
      mergeId: merged.merge.id,
      originTagId: "",
      createdAtMs: nowRef.now,
    },
  ]);
  const movedRow = stored.tagAssignments.find(
    (row) => row.resourceId === ITEM1 && row.tagId === golang.id,
  );
  expect(movedRow).toMatchObject({
    mergeId: merged.merge.id,
    mergeRole: "moved",
  });
  const duplicateRow = stored.tagAssignments.find(
    (row) => row.resourceId === ITEM2 && row.tagId === goTag.id,
  );
  expect(duplicateRow).toMatchObject({
    mergeId: merged.merge.id,
    mergeRole: "duplicate",
  });
  expect(stored.tagAuditRows.at(-1)).toMatchObject({
    action: "merge",
    tagId: goTag.id,
    mergeId: merged.merge.id,
    origin: "agent",
    before: "go",
    after: "golang",
  });

  expect((await service.listTags()).map((tag) => tag.name)).toEqual([
    "golang",
  ]);
  expect(
    (await service.listTags({ includeMerged: true })).map((tag) => tag.name),
  ).toEqual(["go", "golang"]);
  expect(
    (await service.listTagAssignments({ tagId: goTag.id })).length,
  ).toBe(0);
  expect(
    (await service.listTagAssignments({ tagId: golang.id })).length,
  ).toBe(2);
  expect((await service.getTagByName("go"))?.id).toBe(golang.id);

  const aliasCreated = await service.createTag({ name: "Go" });
  expect(aliasCreated.created).toBe(false);
  expect(aliasCreated.tag.id).toBe(golang.id);

  await expect(
    service.assignTag({ tagId: goTag.id, resourceId: ITEM3 }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.renameTag({ tagId: goTag.id, name: "gopher" }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.mergeTags({ sourceTagId: goTag.id, targetTagId: goTag.id }),
  ).rejects.toMatchObject({ code: "invalid" });
  const third = (await service.createTag({ name: "Third" })).tag;
  await expect(
    service.mergeTags({ sourceTagId: goTag.id, targetTagId: third.id }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.mergeTags({ sourceTagId: third.id, targetTagId: goTag.id }),
  ).rejects.toMatchObject({ code: "conflict" });

  const generationBeforeRepeat = (await storedState(root)).generation;
  const repeat = await service.mergeTags({
    sourceTagId: goTag.id,
    targetTagId: golang.id,
  });
  expect(repeat.changed).toBe(false);
  expect(repeat.merge.id).toBe(merged.merge.id);
  stored = await storedState(root);
  expect(stored.generation).toBe(generationBeforeRepeat);
  expect(stored.tagMerges.length).toBe(1);
  expect(
    stored.tagAuditRows.filter((row) => row.action === "merge").length,
  ).toBe(1);

  nowRef.now += 1000;
  const undone = await service.undoTagMerge({ mergeId: merged.merge.id });
  expect(undone.undoneAtMs).toBe(nowRef.now);
  stored = await storedState(root);
  expect(
    stored.tags.find((tag) => tag.id === goTag.id)?.mergedInto,
  ).toBe("");
  expect(stored.tagAliases).toEqual([]);
  expect(
    stored.tagAssignments
      .filter((row) => row.tagId === goTag.id)
      .map((row) => row.resourceId)
      .sort(),
  ).toEqual([ITEM1, ITEM2]);
  expect(
    stored.tagAssignments
      .filter((row) => row.tagId === goTag.id)
      .every((row) => row.mergeId === "" && row.mergeRole === ""),
  ).toBe(true);
  expect(
    stored.tagAssignments.filter((row) => row.tagId === golang.id).length,
  ).toBe(1);
  expect(stored.tagAuditRows.at(-1)).toMatchObject({
    action: "undo_merge",
    tagId: goTag.id,
    mergeId: merged.merge.id,
    origin: "agent",
    before: "golang",
    after: "go",
  });
  await expect(
    service.undoTagMerge({ mergeId: merged.merge.id }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.undoTagMerge({ mergeId: UNKNOWN_MERGE }),
  ).rejects.toMatchObject({ code: "not_found" });

  nowRef.now += 1000;
  const secondMerge = await service.mergeTags({
    sourceTagId: goTag.id,
    targetTagId: golang.id,
  });
  expect(secondMerge.changed).toBe(true);
  expect(secondMerge.merge.id).not.toBe(merged.merge.id);
  const movedAssignment = (
    await service.listTagAssignments({ tagId: golang.id, resourceId: ITEM1 })
  )[0];
  await service.unassignTag({ assignmentId: movedAssignment.id });
  nowRef.now += 1000;
  await service.undoTagMerge({ mergeId: secondMerge.merge.id });
  stored = await storedState(root);
  expect(
    stored.tagAssignments
      .filter((row) => row.tagId === goTag.id)
      .map((row) => row.resourceId),
  ).toEqual([ITEM2]);
  expect(
    stored.tagAssignments.some((row) => row.id === movedAssignment.id),
  ).toBe(false);
  expect(
    stored.tagAuditRows.filter(
      (row) => row.action === "merge" || row.action === "undo_merge",
    ).length,
  ).toBe(4);
});

test("a later merge supersedes the earlier merge and its undo is refused", async () => {
  const root = isolatedTestRoot("tags-supersede");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef, [ITEM1]);
  const a = (await service.createTag({ name: "A" })).tag;
  const b = (await service.createTag({ name: "B" })).tag;
  const c = (await service.createTag({ name: "C" })).tag;
  await service.assignTag({ tagId: a.id, resourceId: ITEM1 });

  const first = await service.mergeTags({
    sourceTagId: a.id,
    targetTagId: b.id,
    origin: "agent",
  });
  nowRef.now += 1000;
  const second = await service.mergeTags({
    sourceTagId: b.id,
    targetTagId: c.id,
    origin: "agent",
  });
  expect(second.changed).toBe(true);
  expect(second.merge).toMatchObject({ moved: 1, duplicate: 0 });

  let stored = await storedState(root);
  const firstRow = stored.tagMerges.find((row) => row.id === first.merge.id);
  expect(firstRow?.supersededAtMs).toBe(nowRef.now);
  expect(firstRow?.undoneAtMs).toBeNull();
  expect(
    stored.tagAssignments.filter((row) => row.tagId === c.id).length,
  ).toBe(1);
  expect(stored.tagAliases.map((alias) => [alias.name, alias.tagId])).toEqual([
    ["a", c.id],
    ["b", c.id],
  ]);

  await expect(
    service.undoTagMerge({ mergeId: first.merge.id }),
  ).rejects.toMatchObject({ code: "conflict" });

  nowRef.now += 1000;
  await service.undoTagMerge({ mergeId: second.merge.id });
  stored = await storedState(root);
  expect(
    stored.tags.find((tag) => tag.id === a.id)?.mergedInto,
  ).toBe(b.id);
  expect(
    stored.tags.find((tag) => tag.id === b.id)?.mergedInto,
  ).toBe("");
  expect(
    stored.tagAssignments
      .filter((row) => row.tagId === b.id)
      .map((row) => row.resourceId),
  ).toEqual([ITEM1]);
  expect(stored.tagAliases).toEqual([
    {
      name: "a",
      tagId: b.id,
      origin: "agent",
      mergeId: "",
      originTagId: "",
      createdAtMs: nowRef.now - 2000,
    },
  ]);
});

test("delete fails closed without confirmation and removes tag, assignments, and aliases when confirmed", async () => {
  const root = isolatedTestRoot("tags-delete");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef, [ITEM1]);
  const tag = (await service.createTag({ name: "Reading Notes" })).tag;
  await service.renameTag({ tagId: tag.id, name: "Notes" });
  await service.assignTag({ tagId: tag.id, resourceId: ITEM1 });

  const generationBefore = (await storedState(root)).generation;
  await expect(service.deleteTag({ tagId: tag.id })).rejects.toMatchObject({
    code: "confirmation_required",
  });
  await expect(
    service.deleteTag({ tagId: tag.id, confirmed: false }),
  ).rejects.toMatchObject({ code: "confirmation_required" });
  await expect(
    service.deleteTag({ tagId: tag.id, origin: "agent" }),
  ).rejects.toMatchObject({ code: "confirmation_required" });
  expect((await storedState(root)).generation).toBe(generationBefore);

  const source = (await service.createTag({ name: "Merged Source" })).tag;
  const target = (await service.createTag({ name: "Merge Target" })).tag;
  await service.mergeTags({ sourceTagId: source.id, targetTagId: target.id });
  await expect(
    service.deleteTag({ tagId: source.id, confirmed: true }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.deleteTag({ tagId: target.id, confirmed: true }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.deleteTag({ tagId: UNKNOWN_TAG, confirmed: true }),
  ).rejects.toMatchObject({ code: "not_found" });

  nowRef.now += 1000;
  await service.deleteTag({ tagId: tag.id, confirmed: true });
  const stored = await storedState(root);
  expect(stored.tags.some((row) => row.id === tag.id)).toBe(false);
  expect(stored.tagAssignments.some((row) => row.tagId === tag.id)).toBe(
    false,
  );
  expect(stored.tagAliases.some((row) => row.tagId === tag.id)).toBe(false);
  expect(stored.items.map((item) => item.id)).toEqual([ITEM1]);
  expect(stored.tagAuditRows.at(-1)).toMatchObject({
    action: "delete",
    tagId: tag.id,
    origin: "human",
    before: "notes assignments=1",
    after: "",
  });
  await expect(service.getTag(tag.id)).rejects.toMatchObject({
    code: "not_found",
  });

  const agentTag = (await service.createTag({ name: "Agent Tag" })).tag;
  await service.deleteTag({
    tagId: agentTag.id,
    origin: "agent",
    confirmed: true,
  });
  const after = await storedState(root);
  expect(after.tags.some((row) => row.id === agentTag.id)).toBe(false);
  expect(after.tagAuditRows.at(-1)).toMatchObject({
    action: "delete",
    tagId: agentTag.id,
    origin: "agent",
    before: "agent tag assignments=0",
  });
});

test("listTags is bounded at 200 rows", async () => {
  const root = isolatedTestRoot("tags-bounds");
  const nowRef = { now: 1_700_000_000_000 };
  const store = new GenerationStore(root);
  await store.open();
  await store.transact((draft) => {
    for (let index = 0; index < 205; index++) {
      draft.tags.push({
        id: `tg_bound${String(index).padStart(20, "0")}`,
        name: `tag-${String(index).padStart(3, "0")}`,
        origin: "human",
        createdAtMs: 1_700_000_000_000 + index,
        mergedInto: "",
        mergedAtMs: null,
      });
    }
  });
  const service = makeService(root, nowRef);
  await service.open(root);
  const listed = await service.listTags();
  expect(listed.length).toBe(200);
  expect(listed[0].name).toBe("tag-000");
  expect(listed[199].name).toBe("tag-199");
});

function tagValidatorBase(): LibraryStateV1 {
  const state = emptyLibraryState();
  state.generation = 1;
  state.items.push(seededItem(ITEM1, 1_700_000_000_000));
  state.tags.push({
    id: "tg_alpha0000000000000001",
    name: "alpha",
    origin: "human",
    createdAtMs: 1,
    mergedInto: "",
    mergedAtMs: null,
  });
  state.tagAssignments.push({
    id: "ta_alpha0000000000000001",
    tagId: "tg_alpha0000000000000001",
    resourceId: ITEM1,
    origin: "agent",
    reason: "seeded",
    taskId: "tk_seed0000000000000001",
    mergeId: "",
    mergeRole: "",
    createdAtMs: 2,
  });
  return state;
}

function cloneBase(): LibraryStateV1 {
  return JSON.parse(JSON.stringify(tagValidatorBase())) as LibraryStateV1;
}

function captureError(fn: () => void): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the validator to throw");
}

test("validator rejects corrupt tag state and accepts the valid base", () => {
  expect(() => validateLibraryState(tagValidatorBase())).not.toThrow();

  const cases: [string, (state: LibraryStateV1) => void, string][] = [
    [
      "duplicate active name",
      (state) => {
        state.tags.push({
          id: "tg_beta00000000000000001",
          name: "alpha",
          origin: "agent",
          createdAtMs: 3,
          mergedInto: "",
          mergedAtMs: null,
        });
      },
      "duplicate active tag name alpha",
    ],
    [
      "dangling assignment tag",
      (state) => {
        state.tagAssignments[0].tagId = "tg_missing00000000000001";
      },
      "references missing tag",
    ],
    [
      "dangling assignment resource",
      (state) => {
        state.tagAssignments[0].resourceId = "ci_missing00000000000001";
      },
      "references missing resource",
    ],
    [
      "duplicate assignment pair",
      (state) => {
        state.tagAssignments.push({
          ...state.tagAssignments[0],
          id: "ta_beta00000000000000001",
        });
      },
      "duplicate tag assignment for",
    ],
    [
      "dangling assignment merge",
      (state) => {
        state.tagAssignments[0].mergeId = "tm_missing00000000000001";
        state.tagAssignments[0].mergeRole = "moved";
      },
      "references missing merge",
    ],
    [
      "dangling alias tag",
      (state) => {
        state.tagAliases.push({
          name: "old alpha",
          tagId: "tg_missing00000000000001",
          origin: "human",
          mergeId: "",
          originTagId: "",
          createdAtMs: 4,
        });
      },
      "references missing tag",
    ],
    [
      "alias colliding with an active name",
      (state) => {
        state.tagAliases.push({
          name: "alpha",
          tagId: "tg_alpha0000000000000001",
          origin: "human",
          mergeId: "",
          originTagId: "",
          createdAtMs: 4,
        });
      },
      "collides with an active tag name",
    ],
    [
      "merged cycle",
      (state) => {
        state.tags.push({
          id: "tg_beta00000000000000001",
          name: "beta",
          origin: "human",
          createdAtMs: 3,
          mergedInto: "tg_alpha0000000000000001",
          mergedAtMs: 5,
        });
        state.tags[0].mergedInto = "tg_beta00000000000000001";
        state.tags[0].mergedAtMs = 6;
      },
      "merged-tag cycle",
    ],
    [
      "self merge",
      (state) => {
        state.tags[0].mergedInto = "tg_alpha0000000000000001";
        state.tags[0].mergedAtMs = 5;
      },
      "merged into itself",
    ],
    [
      "merged target missing",
      (state) => {
        state.tags[0].mergedInto = "tg_missing00000000000001";
        state.tags[0].mergedAtMs = 5;
      },
      "references missing tag",
    ],
    [
      "invalid origin",
      (state) => {
        (state.tags[0] as unknown as { origin: string }).origin = "bot";
      },
      "origin bot is invalid",
    ],
    [
      "non-canonical name",
      (state) => {
        state.tags[0].name = "Alpha  Beta";
      },
      "is not canonical",
    ],
    [
      "missing collection",
      (state) => {
        (state as unknown as Record<string, unknown>).tags = undefined;
      },
      "tags is not an array",
    ],
    [
      "invalid audit action",
      (state) => {
        state.tagAuditRows.push({
          id: "au_alpha0000000000000001",
          tagId: "tg_alpha0000000000000001",
          mergeId: "",
          action: "explode" as never,
          origin: "human",
          before: "",
          after: "",
          createdAtMs: 7,
        });
      },
      "action is invalid",
    ],
  ];

  for (const [name, mutate, message] of cases) {
    const bad = cloneBase();
    mutate(bad);
    const error = captureError(() => validateLibraryState(bad));
    expect(error instanceof CoreError).toBe(true);
    expect((error as CoreError).code).toBe("store");
    expect((error as Error).message).toContain("invalid library state");
    expect((error as Error).message).toContain(message);
    expect(name.length).toBeGreaterThan(0);
  }
});
