import { expect, test } from "nsh/test";
import {
  assignTag,
  capturePdf,
  createTag,
  deleteTag,
  listTagAssignments,
  listTags,
  mergeTags,
  open,
  undoTagMerge,
} from "../api/reader-core";
import { isolatedTestRoot, makeSyntheticPdf } from "./test-fixtures";

test("api tags delegate to the core", async () => {
  const root = isolatedTestRoot("api-tags");
  await open(root);

  const captured = await capturePdf(makeSyntheticPdf(), "api-tags.pdf");
  const itemId = captured.item.id;

  const created = await createTag({ name: "  Api   Tags ", origin: "agent" });
  expect(created.created).toBe(true);
  expect(created.tag.name).toBe("api tags");
  expect(created.tag.origin).toBe("agent");

  const duplicate = await createTag({ name: "API TAGS" });
  expect(duplicate.created).toBe(false);
  expect(duplicate.tag.id).toBe(created.tag.id);

  const assigned = await assignTag({
    tagId: created.tag.id,
    resourceId: itemId,
    origin: "agent",
    reason: "same topic",
    taskId: "tk_api000000000000001",
  });
  expect(assigned.created).toBe(true);
  expect(assigned.assignment).toMatchObject({
    origin: "agent",
    reason: "same topic",
    taskId: "tk_api000000000000001",
  });
  const repeated = await assignTag({ tagId: created.tag.id, resourceId: itemId });
  expect(repeated.created).toBe(false);
  expect(repeated.assignment.id).toBe(assigned.assignment.id);

  const second = (await createTag({ name: "Second" })).tag;
  await assignTag({ tagId: second.id, resourceId: itemId });

  const merged = await mergeTags({
    sourceTagId: created.tag.id,
    targetTagId: second.id,
    origin: "agent",
  });
  expect(merged.changed).toBe(true);
  expect(merged.merge).toMatchObject({ moved: 0, duplicate: 1 });
  expect((await listTags()).map((tag) => tag.name)).toEqual(["second"]);

  const undone = await undoTagMerge({ mergeId: merged.merge.id });
  expect(undone.undoneAtMs).not.toBeNull();
  expect((await listTags()).map((tag) => tag.name)).toEqual([
    "api tags",
    "second",
  ]);
  expect(
    (await listTagAssignments({ resourceId: itemId })).length,
  ).toBe(2);

  await expect(deleteTag({ tagId: second.id })).rejects.toMatchObject({
    code: "confirmation_required",
  });
  await deleteTag({ tagId: second.id, confirmed: true });
  expect((await listTags()).map((tag) => tag.name)).toEqual(["api tags"]);
  expect(
    (await listTagAssignments({ resourceId: itemId })).map(
      (row) => row.tagId,
    ),
  ).toEqual([created.tag.id]);
});
