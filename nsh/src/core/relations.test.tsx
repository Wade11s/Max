import { expect, test } from "nsh/test";
import { ReaderService } from "./service";
import { GenerationStore, validateLibraryState } from "./store";
import { isolatedTestRoot, runeIndexOf } from "./test-fixtures";
import {
  CoreError,
  emptyLibraryState,
  runeCount,
  type ContentItem,
  type ContentVersion,
  type LibraryStateV1,
  type RelationCitationInput,
  type SuggestRelationInput,
  type TextBlockRecord,
} from "./types";

const ITEM_A = "ci_relitem00000000000001";
const ITEM_B = "ci_relitem00000000000002";
const ITEM_C = "ci_relitem00000000000003";
const VER_A1 = "cv_relver00000000000001";
const VER_A2 = "cv_relver00000000000002";
const VER_B1 = "cv_relver00000000000003";
const VER_C1 = "cv_relver00000000000004";
const BLOCK_A1 = "tb_relblock0000000001";
const BLOCK_A2 = "tb_relblock0000000002";
const BLOCK_B1 = "tb_relblock0000000003";
const BLOCK_C1 = "tb_relblock0000000004";
const UNKNOWN_RELATION = "rl_unknown00000000000001";

const TEXT_A1 = "Alpha source marker shared evidence for relations in readers.";
const TEXT_A2 = "Alpha later version marker extends the earlier source evidence.";
const TEXT_B1 = "Beta target marker shared evidence about relations and readers.";
const TEXT_C1 = "Gamma third marker another shared topic for relations.";

type SeededVersion = {
  versionId: string;
  blockId: string;
  text: string;
  page: number;
};

const V_A1: SeededVersion = { versionId: VER_A1, blockId: BLOCK_A1, text: TEXT_A1, page: 1 };
const V_A2: SeededVersion = { versionId: VER_A2, blockId: BLOCK_A2, text: TEXT_A2, page: 1 };
const V_B1: SeededVersion = { versionId: VER_B1, blockId: BLOCK_B1, text: TEXT_B1, page: 2 };
const V_C1: SeededVersion = { versionId: VER_C1, blockId: BLOCK_C1, text: TEXT_C1, page: 3 };

function seededItem(id: string, currentVersionId: string): ContentItem {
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

function seededVersion(
  version: SeededVersion,
  contentId: string,
  ordinal: number,
  hash: string,
): ContentVersion {
  const size = new TextEncoder().encode(version.text).length;
  return {
    id: version.versionId,
    contentId,
    ordinal,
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

function seededBlock(version: SeededVersion, contentId: string): TextBlockRecord {
  return {
    id: version.blockId,
    versionId: version.versionId,
    contentId,
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: runeCount(version.text),
    page: version.page,
    anchor: `seed-${version.blockId}`,
  };
}

async function seedItems(root: string): Promise<void> {
  const store = new GenerationStore(root);
  await store.open();
  const groups: { item: ContentItem; versions: SeededVersion[] }[] = [
    { item: seededItem(ITEM_A, VER_A1), versions: [V_A1, V_A2] },
    { item: seededItem(ITEM_B, VER_B1), versions: [V_B1] },
    { item: seededItem(ITEM_C, VER_C1), versions: [V_C1] },
  ];
  const prepared: { item: ContentItem; versions: ContentVersion[]; blocks: TextBlockRecord[] }[] = [];
  for (const group of groups) {
    const versions: ContentVersion[] = [];
    const blocks: TextBlockRecord[] = [];
    for (const [index, version] of group.versions.entries()) {
      const blob = await store.putBlob(new TextEncoder().encode(version.text), "text/plain");
      versions.push(seededVersion(version, group.item.id, index + 1, blob.hash));
      blocks.push(seededBlock(version, group.item.id));
    }
    prepared.push({ item: group.item, versions, blocks });
  }
  await store.transact((draft) => {
    for (const group of prepared) {
      draft.items.push(group.item);
      draft.versions.push(...group.versions);
      draft.blocks.push(...group.blocks);
    }
  });
}

async function storedState(root: string): Promise<LibraryStateV1> {
  const store = new GenerationStore(root);
  await store.open();
  return store.state;
}

async function openSeeded(root: string, nowRef: { now: number }): Promise<ReaderService> {
  await seedItems(root);
  const service = new ReaderService({ nowMs: () => nowRef.now });
  await service.open(root);
  return service;
}

function citation(
  side: "from" | "to",
  version: SeededVersion,
  quote: string,
): RelationCitationInput {
  const start = runeIndexOf(version.text, quote);
  if (start < 0) throw new Error(`seed text ${version.versionId} lacks quote ${quote}`);
  return {
    side,
    versionId: version.versionId,
    blockId: version.blockId,
    quote,
    startRune: start,
    endRune: start + runeCount(quote),
    page: version.page,
  };
}

function storedCitation(
  side: "from" | "to",
  version: SeededVersion,
  quote: string,
  ordinal: number,
) {
  const input = citation(side, version, quote);
  return { ...input, ordinal, page: version.page };
}

function defaultCitations(): RelationCitationInput[] {
  return [
    citation("from", V_A1, "Alpha source marker"),
    citation("to", V_B1, "Beta target marker"),
  ];
}

function suggestInput(
  overrides: Partial<SuggestRelationInput> = {},
): SuggestRelationInput {
  return {
    fromResourceId: ITEM_A,
    toResourceId: ITEM_B,
    relationType: "related",
    fromVersionId: VER_A1,
    toVersionId: VER_B1,
    rationale: "Both discuss relations",
    origin: "agent",
    taskId: "tk_rel00000000000001",
    citations: defaultCitations(),
    ...overrides,
  };
}

test("suggest creates a directed relation with citations, repeats as a no-op, and never collapses direction or type", async () => {
  const root = isolatedTestRoot("relations-suggest");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);

  const created = await service.suggestRelation(suggestInput());
  expect(created.created).toBe(true);
  expect(created.relation.id.startsWith("rl_")).toBe(true);
  expect(created.relation).toMatchObject({
    fromResourceId: ITEM_A,
    toResourceId: ITEM_B,
    relationType: "related",
    fromVersionId: VER_A1,
    toVersionId: VER_B1,
    rationale: "Both discuss relations",
    evidence: `From ${ITEM_A}: Alpha source marker\nTo ${ITEM_B}: Beta target marker`,
    origin: "agent",
    status: "suggested",
    taskId: "tk_rel00000000000001",
    createdAtMs: nowRef.now,
    updatedAtMs: nowRef.now,
  });

  let stored = await storedState(root);
  expect(stored.relations).toHaveLength(1);
  expect(stored.relationCitations).toHaveLength(2);
  expect(stored.relationCitations[0]).toEqual({
    relationId: created.relation.id,
    ...defaultCitations()[0],
    ordinal: 0,
  });
  expect(stored.relationCitations[1]).toEqual({
    relationId: created.relation.id,
    ...defaultCitations()[1],
    ordinal: 0,
  });
  expect(
    (await service.listRelationCitations({ relationId: created.relation.id })).map(
      (row) => [row.side, row.ordinal, row.quote],
    ),
  ).toEqual([
    ["from", 0, "Alpha source marker"],
    ["to", 0, "Beta target marker"],
  ]);

  const generationBeforeRepeat = stored.generation;
  nowRef.now += 1000;
  const repeat = await service.suggestRelation(
    suggestInput({ rationale: "A different rationale still loses to the first suggestion" }),
  );
  expect(repeat.created).toBe(false);
  expect(repeat.relation.id).toBe(created.relation.id);
  expect(repeat.relation.rationale).toBe("Both discuss relations");
  stored = await storedState(root);
  expect(stored.generation).toBe(generationBeforeRepeat);
  expect(stored.relations).toHaveLength(1);
  expect(stored.relationCitations).toHaveLength(2);

  nowRef.now += 1000;
  const reverse = await service.suggestRelation(
    suggestInput({
      fromResourceId: ITEM_B,
      toResourceId: ITEM_A,
      fromVersionId: VER_B1,
      toVersionId: VER_A1,
      rationale: "Reverse direction",
      citations: [
        citation("from", V_B1, "Beta target marker"),
        citation("to", V_A1, "Alpha source marker"),
      ],
    }),
  );
  expect(reverse.created).toBe(true);
  expect(reverse.relation.id).not.toBe(created.relation.id);

  nowRef.now += 1000;
  const extendsRelation = await service.suggestRelation(
    suggestInput({ relationType: "extends", rationale: "Alpha extends Beta" }),
  );
  expect(extendsRelation.created).toBe(true);
  expect(extendsRelation.relation.id).not.toBe(created.relation.id);

  stored = await storedState(root);
  expect(stored.relations).toHaveLength(3);

  const freeText = await service.suggestRelation({
    fromResourceId: ITEM_A,
    toResourceId: ITEM_C,
    relationType: "contradicts",
    fromVersionId: VER_A1,
    toVersionId: VER_C1,
    rationale: "Free text evidence path",
    evidence: "Gamma evidence text",
    origin: "human",
  });
  expect(freeText.created).toBe(true);
  expect(freeText.relation.evidence).toBe("Gamma evidence text");
  stored = await storedState(root);
  expect(stored.relations).toHaveLength(4);
  expect(
    stored.relationCitations.filter((row) => row.relationId === freeText.relation.id),
  ).toEqual([]);
});

test("suggest rejects self relations, unknown endpoints, wrong versions, and bad evidence fail closed", async () => {
  const root = isolatedTestRoot("relations-reject");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);
  const generationBefore = (await storedState(root)).generation;
  const base = suggestInput();

  const cases: [string, SuggestRelationInput, string][] = [
    [
      "self relation",
      suggestInput({
        toResourceId: ITEM_A,
        toVersionId: VER_A1,
        citations: [citation("from", V_A1, "Alpha source marker"), citation("to", V_A1, "Alpha source marker")],
      }),
      "invalid",
    ],
    ["unknown from", suggestInput({ fromResourceId: "ci_unknown00000000000001" }), "not_found"],
    ["unknown to", suggestInput({ toResourceId: "ci_unknown00000000000002" }), "not_found"],
    ["from version of another item", suggestInput({ fromVersionId: VER_B1 }), "invalid"],
    ["unknown from version", suggestInput({ fromVersionId: "cv_unknown00000000000001" }), "not_found"],
    ["empty rationale", suggestInput({ rationale: "  " }), "invalid"],
    ["invalid type", suggestInput({ relationType: "likes" as never }), "invalid"],
    ["invalid origin", suggestInput({ origin: "bot" as never }), "invalid"],
    ["no evidence or citations", suggestInput({ citations: undefined, evidence: undefined }), "invalid"],
    ["empty evidence text", suggestInput({ evidence: "  " }), "invalid"],
    [
      "only from citations",
      suggestInput({ citations: [citation("from", V_A1, "Alpha source marker")] }),
      "invalid",
    ],
    [
      "too many from citations",
      suggestInput({
        citations: [
          citation("from", V_A1, "Alpha source marker"),
          citation("from", V_A1, "shared evidence"),
          citation("from", V_A1, "relations in readers"),
          citation("from", V_A1, "for relations"),
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "invalid",
    ],
    [
      "invalid citation side",
      suggestInput({
        citations: [
          { ...citation("from", V_A1, "Alpha source marker"), side: "middle" as never },
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "invalid",
    ],
    [
      "citation version belongs to the other endpoint",
      suggestInput({
        citations: [
          citation("from", V_B1, "Beta target marker"),
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "invalid",
    ],
    [
      "citation block belongs to another version",
      suggestInput({
        citations: [
          { ...citation("from", V_A1, "Alpha source marker"), blockId: BLOCK_C1 },
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "invalid",
    ],
    [
      "citation page mismatch",
      suggestInput({
        citations: [
          { ...citation("from", V_A1, "Alpha source marker"), page: 99 },
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "invalid",
    ],
    [
      "citation range outside its block",
      suggestInput({
        citations: [
          {
            ...citation("from", V_A1, "Alpha source marker"),
            endRune: runeCount(TEXT_A1) + 5,
          },
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "invalid",
    ],
    [
      "citation quote length does not match its range",
      suggestInput({
        citations: [
          { ...citation("from", V_A1, "Alpha source marker"), quote: "Alpha" },
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "invalid",
    ],
    [
      "citation quote does not match the normalized blob slice",
      suggestInput({
        citations: [
          { ...citation("from", V_A1, "Alpha source marker"), quote: "Alphx source marker" },
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "invalid",
    ],
    [
      "citation unknown block",
      suggestInput({
        citations: [
          { ...citation("from", V_A1, "Alpha source marker"), blockId: "tb_unknown00000000000001" },
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "not_found",
    ],
    [
      "citation unknown version",
      suggestInput({
        citations: [
          { ...citation("from", V_A1, "Alpha source marker"), versionId: "cv_unknown00000000000001" },
          citation("to", V_B1, "Beta target marker"),
        ],
      }),
      "not_found",
    ],
  ];

  for (const [name, input, code] of cases) {
    expect(name.length).toBeGreaterThan(0);
    await expect(service.suggestRelation(input)).rejects.toMatchObject({ code });
  }
  expect(base.rationale).toBe("Both discuss relations");
  const stored = await storedState(root);
  expect(stored.generation).toBe(generationBefore);
  expect(stored.relations).toEqual([]);
  expect(stored.relationCitations).toEqual([]);
  expect(stored.relationDismissals).toEqual([]);
});

test("pin moves suggested to pinned, is idempotent, and rejects unknown relations", async () => {
  const root = isolatedTestRoot("relations-pin");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);
  const created = await service.suggestRelation(suggestInput());

  nowRef.now += 1000;
  const pinned = await service.pinRelation({ relationId: created.relation.id });
  expect(pinned).toMatchObject({
    id: created.relation.id,
    status: "pinned",
    createdAtMs: 1_700_000_000_000,
    updatedAtMs: nowRef.now,
  });
  expect((await service.getRelation(created.relation.id)).status).toBe("pinned");

  const generationBeforeRepeat = (await storedState(root)).generation;
  nowRef.now += 1000;
  const repeat = await service.pinRelation({ relationId: created.relation.id });
  expect(repeat.status).toBe("pinned");
  expect(repeat.updatedAtMs).toBe(pinned.updatedAtMs);
  expect((await storedState(root)).generation).toBe(generationBeforeRepeat);

  await expect(service.pinRelation({ relationId: UNKNOWN_RELATION })).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(service.pinRelation({ relationId: "xx_nope" })).rejects.toMatchObject({
    code: "invalid",
  });
  await expect(service.getRelation(UNKNOWN_RELATION)).rejects.toMatchObject({
    code: "not_found",
  });
});

test("dismiss is idempotent with history, blocks the same version pair, and rejects pinning", async () => {
  const root = isolatedTestRoot("relations-dismiss");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);
  const created = await service.suggestRelation(suggestInput());

  nowRef.now += 1000;
  const dismissal = await service.dismissRelation({ relationId: created.relation.id });
  expect(dismissal).toEqual({
    fromResourceId: ITEM_A,
    toResourceId: ITEM_B,
    relationType: "related",
    fromVersionId: VER_A1,
    toVersionId: VER_B1,
    dismissedAtMs: nowRef.now,
  });
  let stored = await storedState(root);
  expect(stored.relationDismissals).toEqual([dismissal]);
  expect(stored.relations[0]).toMatchObject({
    id: created.relation.id,
    status: "dismissed",
    updatedAtMs: nowRef.now,
  });

  const generationBeforeRepeat = stored.generation;
  nowRef.now += 1000;
  const repeat = await service.dismissRelation({ relationId: created.relation.id });
  expect(repeat).toEqual(dismissal);
  stored = await storedState(root);
  expect(stored.generation).toBe(generationBeforeRepeat);
  expect(stored.relationDismissals).toHaveLength(1);

  expect(await service.listRelationDismissals({ resourceId: ITEM_A })).toEqual([dismissal]);
  expect(await service.listRelationDismissals({ resourceId: ITEM_B })).toEqual([dismissal]);
  expect(await service.listRelationDismissals({ resourceId: ITEM_C })).toEqual([]);

  await expect(service.suggestRelation(suggestInput())).rejects.toMatchObject({
    code: "conflict",
  });
  await expect(
    service.pinRelation({ relationId: created.relation.id }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.dismissRelation({ relationId: UNKNOWN_RELATION }),
  ).rejects.toMatchObject({ code: "not_found" });
  stored = await storedState(root);
  expect(stored.relations).toHaveLength(1);

  nowRef.now += 1000;
  const laterVersion = await service.suggestRelation(
    suggestInput({
      fromVersionId: VER_A2,
      citations: [
        citation("from", V_A2, "Alpha later version marker"),
        citation("to", V_B1, "Beta target marker"),
      ],
    }),
  );
  expect(laterVersion.created).toBe(true);
  expect(laterVersion.relation.id).not.toBe(created.relation.id);

  nowRef.now += 1000;
  const reverse = await service.suggestRelation(
    suggestInput({
      fromResourceId: ITEM_B,
      toResourceId: ITEM_A,
      fromVersionId: VER_B1,
      toVersionId: VER_A1,
      citations: [
        citation("from", V_B1, "Beta target marker"),
        citation("to", V_A1, "Alpha source marker"),
      ],
    }),
  );
  expect(reverse.created).toBe(true);
});

test("listRelations includes both directions newest updated first", async () => {
  const root = isolatedTestRoot("relations-list");
  const nowRef = { now: 1_700_000_000_000 };
  const service = await openSeeded(root, nowRef);

  const first = await service.suggestRelation(suggestInput());
  nowRef.now += 1000;
  const incoming = await service.suggestRelation(
    suggestInput({
      fromResourceId: ITEM_B,
      toResourceId: ITEM_A,
      fromVersionId: VER_B1,
      toVersionId: VER_A1,
      citations: [
        citation("from", V_B1, "Beta target marker"),
        citation("to", V_A1, "Alpha source marker"),
      ],
    }),
  );
  nowRef.now += 1000;
  const outgoing = await service.suggestRelation(
    suggestInput({
      toResourceId: ITEM_C,
      toVersionId: VER_C1,
      citations: [
        citation("from", V_A1, "Alpha source marker"),
        citation("to", V_C1, "Gamma third marker"),
      ],
    }),
  );
  nowRef.now += 1000;
  await service.pinRelation({ relationId: first.relation.id });

  expect(
    (await service.listRelations({ resourceId: ITEM_A })).map((row) => row.id),
  ).toEqual([first.relation.id, outgoing.relation.id, incoming.relation.id]);
  expect(
    (await service.listRelations({ resourceId: ITEM_B })).map((row) => row.id),
  ).toEqual([first.relation.id, incoming.relation.id]);
  expect(
    (await service.listRelations({ resourceId: ITEM_C })).map((row) => row.id),
  ).toEqual([outgoing.relation.id]);
  expect(await service.listRelations({ resourceId: "ci_unknown00000000000001" })).toEqual([]);
  await expect(service.listRelations({ resourceId: "xx_nope" })).rejects.toMatchObject({
    code: "invalid",
  });
  expect(await service.listRelationCitations({ relationId: UNKNOWN_RELATION })).toEqual([]);
});

test("listRelations is bounded at 200 rows", async () => {
  const root = isolatedTestRoot("relations-bounds");
  const nowRef = { now: 1_700_000_000_000 };
  await seedItems(root);
  const store = new GenerationStore(root);
  await store.open();
  const relationId = (index: number) => `rl_bound${String(index).padStart(20, "0")}`;
  await store.transact((draft) => {
    for (let index = 0; index < 205; index++) {
      const itemId = `ci_bound${String(index).padStart(20, "0")}`;
      draft.items.push(seededItem(itemId, ""));
      draft.relations.push({
        id: relationId(index),
        fromResourceId: ITEM_A,
        toResourceId: itemId,
        relationType: "related",
        fromVersionId: "",
        toVersionId: "",
        rationale: "bound seed",
        evidence: "bound evidence",
        origin: "human",
        status: "suggested",
        taskId: "",
        createdAtMs: 1_700_000_000_000 + index,
        updatedAtMs: 1_700_000_000_000 + index,
      });
    }
  });
  const service = new ReaderService({ nowMs: () => nowRef.now });
  await service.open(root);
  const listed = await service.listRelations({ resourceId: ITEM_A });
  expect(listed).toHaveLength(200);
  expect(listed[0].id).toBe(relationId(204));
  expect(listed[199].id).toBe(relationId(5));
});

function validatorBase(): LibraryStateV1 {
  const state = emptyLibraryState();
  state.generation = 1;
  state.items.push(seededItem(ITEM_A, VER_A1), seededItem(ITEM_B, VER_B1));
  state.versions.push(
    seededVersion(V_A1, ITEM_A, 1, "a".repeat(64)),
    seededVersion(V_B1, ITEM_B, 1, "b".repeat(64)),
  );
  state.blocks.push(seededBlock(V_A1, ITEM_A), seededBlock(V_B1, ITEM_B));
  state.relations.push({
    id: "rl_alpha0000000000000001",
    fromResourceId: ITEM_A,
    toResourceId: ITEM_B,
    relationType: "related",
    fromVersionId: VER_A1,
    toVersionId: VER_B1,
    rationale: "Both discuss relations",
    evidence: "Alpha source marker",
    origin: "agent",
    status: "suggested",
    taskId: "tk_rel00000000000001",
    createdAtMs: 1,
    updatedAtMs: 2,
  });
  state.relationCitations.push(
    { relationId: "rl_alpha0000000000000001", ...storedCitation("from", V_A1, "Alpha source marker", 0) },
    { relationId: "rl_alpha0000000000000001", ...storedCitation("to", V_B1, "Beta target marker", 0) },
  );
  state.relationDismissals.push({
    fromResourceId: ITEM_B,
    toResourceId: ITEM_A,
    relationType: "contradicts",
    fromVersionId: VER_B1,
    toVersionId: VER_A1,
    dismissedAtMs: 3,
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

test("validator rejects corrupt relations, citations, and dismissals and accepts the valid base", () => {
  expect(() => validateLibraryState(validatorBase())).not.toThrow();

  const cases: [string, (state: LibraryStateV1) => void, string][] = [
    [
      "missing relations collection",
      (state) => {
        (state as unknown as Record<string, unknown>).relations = undefined;
      },
      "relations is not an array",
    ],
    [
      "self relation",
      (state) => {
        state.relations[0].toResourceId = ITEM_A;
      },
      "connects a resource to itself",
    ],
    [
      "unknown relation type",
      (state) => {
        (state.relations[0] as unknown as { relationType: string }).relationType = "likes";
      },
      "type likes is invalid",
    ],
    [
      "unknown relation status",
      (state) => {
        (state.relations[0] as unknown as { status: string }).status = "archived";
      },
      "status archived is invalid",
    ],
    [
      "duplicate relation id",
      (state) => {
        state.relations.push({ ...state.relations[0] });
      },
      "duplicate relation rl_alpha",
    ],
    [
      "duplicate directed key",
      (state) => {
        state.relations.push({ ...state.relations[0], id: "rl_beta00000000000000001" });
      },
      "duplicate relation key",
    ],
    [
      "dangling endpoint",
      (state) => {
        state.relations[0].toResourceId = "ci_missing00000000000001";
      },
      "references missing item",
    ],
    [
      "declared version belongs to another item",
      (state) => {
        state.relations[0].fromVersionId = VER_B1;
      },
      "belongs to",
    ],
    [
      "empty rationale",
      (state) => {
        state.relations[0].rationale = "  ";
      },
      "field rationale is empty",
    ],
    [
      "dangling citation relation",
      (state) => {
        state.relationCitations[0].relationId = "rl_missing00000000000001";
      },
      "references missing relation",
    ],
    [
      "invalid citation side",
      (state) => {
        (state.relationCitations[0] as unknown as { side: string }).side = "middle";
      },
      "side middle is invalid",
    ],
    [
      "duplicate citation ordinal",
      (state) => {
        state.relationCitations.push({ ...state.relationCitations[0] });
      },
      "duplicate relation citation",
    ],
    [
      "too many citations on one side",
      (state) => {
        state.relationCitations.push(
          { relationId: "rl_alpha0000000000000001", ...storedCitation("from", V_A1, "Alpha", 1) },
          { relationId: "rl_alpha0000000000000001", ...storedCitation("from", V_A1, "source", 2) },
          { relationId: "rl_alpha0000000000000001", ...storedCitation("from", V_A1, "marker", 3) },
        );
      },
      "exceeds 3 citations per side",
    ],
    [
      "citation version belongs to the other endpoint",
      (state) => {
        state.relationCitations[0].versionId = VER_B1;
        state.relationCitations[0].blockId = BLOCK_B1;
        state.relationCitations[0].startRune = 0;
        state.relationCitations[0].endRune = 5;
        state.relationCitations[0].quote = "Beta ";
        state.relationCitations[0].page = 2;
      },
      "belongs to",
    ],
    [
      "dangling citation block",
      (state) => {
        state.relationCitations[0].blockId = "tb_missing00000000000001";
      },
      "references missing block",
    ],
    [
      "citation block belongs to another version",
      (state) => {
        state.relationCitations[0].blockId = BLOCK_B1;
      },
      "block does not belong",
    ],
    [
      "citation range outside its block",
      (state) => {
        state.relationCitations[0].endRune = runeCount(TEXT_A1) + 1;
      },
      "range is outside its block",
    ],
    [
      "citation quote does not match its range",
      (state) => {
        state.relationCitations[0].quote = "Alpha";
      },
      "quote does not match its range",
    ],
    [
      "citation page does not match its block",
      (state) => {
        state.relationCitations[0].page = 99;
      },
      "does not match block page",
    ],
    [
      "citation page invalid",
      (state) => {
        state.relationCitations[0].page = 0;
      },
      "page is invalid",
    ],
    [
      "duplicate dismissal key",
      (state) => {
        state.relationDismissals.push({ ...state.relationDismissals[0] });
      },
      "duplicate relation dismissal key",
    ],
    [
      "self dismissal",
      (state) => {
        state.relationDismissals[0].toResourceId = ITEM_B;
      },
      "connects a resource to itself",
    ],
    [
      "dismissal unknown type",
      (state) => {
        (state.relationDismissals[0] as unknown as { relationType: string }).relationType = "likes";
      },
      "relation dismissal type likes is invalid",
    ],
    [
      "dismissal version belongs to another item",
      (state) => {
        state.relationDismissals[0].fromVersionId = VER_A1;
      },
      "belongs to",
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
