import { expect, test } from "nsh/test";
import {
  dismissRelation,
  getRelation,
  listRelationCitations,
  listRelationDismissals,
  listRelations,
  open,
  pinRelation,
  suggestRelation,
} from "../api/reader-core";
import { GenerationStore } from "./store";
import { isolatedTestRoot, runeIndexOf } from "./test-fixtures";
import { runeCount, type ContentItem, type ContentVersion, type TextBlockRecord } from "./types";

const ITEM_A = "ci_apirelitem000000000001";
const ITEM_B = "ci_apirelitem000000000002";
const VER_A = "cv_apirelver00000000001";
const VER_B = "cv_apirelver00000000002";
const BLOCK_A = "tb_apirelblock00000001";
const BLOCK_B = "tb_apirelblock00000002";
const TEXT_A = "Alpha api marker shared evidence for relations.";
const TEXT_B = "Beta api marker shared evidence about relations.";

function item(id: string, currentVersionId: string): ContentItem {
  return {
    id,
    title: `Seeded ${id}`,
    author: "",
    source: "",
    canonicalUrl: `https://example.com/${id}`,
    contentType: "blog",
    currentVersionId,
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

function version(id: string, contentId: string, text: string, hash: string): ContentVersion {
  const size = new TextEncoder().encode(text).length;
  return {
    id,
    contentId,
    ordinal: 1,
    state: "succeeded",
    originalHash: hash,
    originalSize: size,
    originalMediaType: "text/plain",
    normalizedHash: hash,
    normalizedSize: size,
    normalizedMediaType: "text/plain",
    parser: "seed",
    sanitizer: "seed",
    retrieval: "seed",
    aliases: [],
    createdAtMs: 1_700_000_000_000,
    finalizedAtMs: 1_700_000_000_000,
  };
}

function block(id: string, versionId: string, contentId: string, text: string, page: number): TextBlockRecord {
  return {
    id,
    versionId,
    contentId,
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: runeCount(text),
    page,
    anchor: `seed-${id}`,
  };
}

async function seed(root: string): Promise<void> {
  const store = new GenerationStore(root);
  await store.open();
  const blobA = await store.putBlob(new TextEncoder().encode(TEXT_A), "text/plain");
  const blobB = await store.putBlob(new TextEncoder().encode(TEXT_B), "text/plain");
  await store.transact((draft) => {
    draft.items.push(item(ITEM_A, VER_A), item(ITEM_B, VER_B));
    draft.versions.push(version(VER_A, ITEM_A, TEXT_A, blobA.hash), version(VER_B, ITEM_B, TEXT_B, blobB.hash));
    draft.blocks.push(block(BLOCK_A, VER_A, ITEM_A, TEXT_A, 1), block(BLOCK_B, VER_B, ITEM_B, TEXT_B, 2));
  });
}

function quoteRange(text: string, quote: string): { startRune: number; endRune: number } {
  const startRune = runeIndexOf(text, quote);
  return { startRune, endRune: startRune + runeCount(quote) };
}

test("api relations delegate to the core", async () => {
  const root = isolatedTestRoot("api-relations");
  await seed(root);
  await open(root);

  const created = await suggestRelation({
    fromResourceId: ITEM_A,
    toResourceId: ITEM_B,
    relationType: "related",
    fromVersionId: VER_A,
    toVersionId: VER_B,
    rationale: "Both discuss relations",
    origin: "agent",
    taskId: "tk_apirel00000000000001",
    citations: [
      { side: "from", versionId: VER_A, blockId: BLOCK_A, quote: "Alpha api marker", ...quoteRange(TEXT_A, "Alpha api marker"), page: 1 },
      { side: "to", versionId: VER_B, blockId: BLOCK_B, quote: "Beta api marker", ...quoteRange(TEXT_B, "Beta api marker"), page: 2 },
    ],
  });
  expect(created.created).toBe(true);
  expect(created.relation.status).toBe("suggested");
  expect(created.relation.id.startsWith("rl_")).toBe(true);

  expect((await listRelations({ resourceId: ITEM_A })).map((row) => row.id)).toEqual([
    created.relation.id,
  ]);
  expect((await listRelations({ resourceId: ITEM_B })).map((row) => row.id)).toEqual([
    created.relation.id,
  ]);
  expect(
    (await listRelationCitations({ relationId: created.relation.id })).map((row) => row.quote),
  ).toEqual(["Alpha api marker", "Beta api marker"]);

  const pinned = await pinRelation({ relationId: created.relation.id });
  expect(pinned.status).toBe("pinned");
  expect((await getRelation(created.relation.id)).status).toBe("pinned");

  const dismissal = await dismissRelation({ relationId: created.relation.id });
  expect(dismissal).toMatchObject({
    fromResourceId: ITEM_A,
    toResourceId: ITEM_B,
    relationType: "related",
    fromVersionId: VER_A,
    toVersionId: VER_B,
  });
  expect((await listRelationDismissals({ resourceId: ITEM_A })).length).toBe(1);
  expect((await getRelation(created.relation.id)).status).toBe("dismissed");
});
