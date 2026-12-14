import { expect, test } from "nsh/test";
import {
  assignTag,
  capturePdf,
  completeRelationsTask,
  confirmTagDeleteProposal,
  createTag,
  listTagAssignments,
  listTagDeleteProposals,
  listTags,
  open,
  readerSnapshot,
  startTask,
  submitTask,
} from "../api/reader-core";
import { isolatedTestRoot, makeSyntheticPdf } from "./test-fixtures";

test("api delete proposals list and confirm through the core", async () => {
  const root = isolatedTestRoot("api-tag-proposals");
  await open(root);

  const captured = await capturePdf(makeSyntheticPdf(), "api-proposals.pdf");
  const itemId = captured.item.id;
  const created = (await createTag({ name: "Disposable" })).tag;
  await assignTag({ tagId: created.id, resourceId: itemId });

  const submitted = await submitTask({
    kind: "discover_relations",
    agentId: "pi",
    provider: "magpie",
    modelId: "test-model",
    language: "en",
    idempotencyKey: "relations:api-proposals-1",
    contentId: itemId,
  });
  await startTask({ taskId: submitted.task.id });
  const outcome = await completeRelationsTask({
    taskId: submitted.task.id,
    proposals: [],
    tagOperations: [
      { kind: "delete-proposal", name: "disposable", reason: "generic" },
    ],
  });
  expect(outcome.task.state).toBe("succeeded");
  expect(outcome.tagOperations).toHaveLength(1);
  expect(outcome.tagOperations[0].proposal).toMatchObject({
    tagId: created.id,
    tagName: "disposable",
    reason: "generic",
    resolvedAtMs: null,
  });

  // The proposal alone deletes nothing.
  expect((await listTags()).map((tag) => tag.name)).toEqual(["disposable"]);
  const proposals = await listTagDeleteProposals();
  expect(proposals).toHaveLength(1);
  expect(proposals[0].id.startsWith("dp_")).toBe(true);

  const deleted = await confirmTagDeleteProposal({ proposalId: proposals[0].id });
  expect(deleted).toMatchObject({ id: created.id, name: "disposable" });
  expect(await listTags()).toEqual([]);
  expect(await listTagAssignments({ resourceId: itemId })).toEqual([]);
  expect(await listTagDeleteProposals()).toEqual([]);
  const all = await listTagDeleteProposals({ openOnly: false });
  expect(all).toHaveLength(1);
  expect(all[0].resolvedAtMs).not.toBeNull();

  // The item itself survives the confirmed tag deletion.
  expect((await readerSnapshot(itemId)).blocks.length).toBeGreaterThan(0);
});
