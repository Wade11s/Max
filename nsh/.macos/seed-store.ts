import { readFile } from "fs/promises";
import { ReaderService } from "../src/core/service";
import type { Fetched } from "../src/core/ingest";

export type SeedOptions = {
  main?: boolean;
  second?: boolean;
  relation?: boolean;
  longTitle?: boolean;
  deleteProposal?: boolean;
};

export const PROPOSAL_TAG_NAME = "macos proposal tag";
export const PROPOSAL_REASON = "Generic and unrelated";

export const LONG_TITLE =
  "A deliberately long synthetic article title that keeps wrapping across several lines in the narrow library list, the reader head, and the Details pane while its controls stay on screen and readable";
const LONG_TITLE_URL_SUFFIX = "-longtitle";

const QUOTE = "citation target";
const RELATION_RATIONALE = "Seeded macOS citation relation";

// The test harness engine has no network stack, so seeding serves the same
// loopback fixture body from a local file written by run_nsh_tests.sh.
async function localFixture(url: string): Promise<Fetched> {
  const root = process.env.MAX_READER_DATA_DIR;
  if (!root) throw new Error("MAX_READER_DATA_DIR is required");
  let html = await readFile(`${root}/fixture.html`, "utf8");
  if (url.endsWith(LONG_TITLE_URL_SUFFIX)) {
    html = html.replaceAll("NSH slice one fixture", LONG_TITLE);
    return { bytes: new TextEncoder().encode(html), finalUrl: url, mediaType: "text/html" };
  }
  const match = /-([0-9]+)$/.exec(url);
  const suffix = match ? ` case ${match[1]}` : "";
  if (suffix) html = html.replaceAll("NSH slice one fixture", `NSH slice one fixture${suffix}`);
  return { bytes: new TextEncoder().encode(html), finalUrl: url, mediaType: "text/html" };
}

function rangeOf(block: { text: string; startRune: number }, text: string) {
  const index = Array.from(block.text).join("").indexOf(text);
  if (index < 0) throw new Error(`block lacks quote ${text}`);
  const startRune = block.startRune + Array.from(block.text.slice(0, index)).length;
  return { startRune, endRune: startRune + Array.from(text).length };
}

export const openMacStore = async (): Promise<ReaderService> => {
  const root = process.env.MAX_READER_DATA_DIR;
  if (!root) throw new Error("MAX_READER_DATA_DIR is required");
  const service = new ReaderService({ fetcher: localFixture });
  await service.open(root);
  return service;
};

// Seed the macOS journeys through the real service, idempotently, so every
// test file starts from the state it asserts instead of a hand-made fixture.
export async function seedMacStore(options: SeedOptions = {}): Promise<void> {
  const root = process.env.MAX_READER_DATA_DIR;
  const base = process.env.MAX_READER_FIXTURE_URL ?? "http://127.0.0.1:8934/article";
  if (!root) throw new Error("MAX_READER_DATA_DIR is required");
  const service = new ReaderService({ fetcher: localFixture });
  await service.open(root);
  const itemIdFor = async (url: string): Promise<string | null> => {
    const items = await service.listItems();
    const found = items.find((item) => item.canonicalUrl === url);
    if (found) return found.id;
    return (await service.captureUrl(url)).item.id;
  };

  let mainId: string | null = null;
  let secondId: string | null = null;

  if (options.main !== false) {
    mainId = await itemIdFor(base);
    if (!mainId) throw new Error("seed main item failed");
    const snapshot = await service.readerSnapshot(mainId);
    const block = snapshot.blocks.find((candidate) => candidate.text.includes(QUOTE));
    if (!block) throw new Error("seed main block missing quote");
    const input = {
      itemId: mainId,
      versionId: snapshot.versionId,
      blockId: block.id,
      ...rangeOf(block, QUOTE),
    };
    if (snapshot.passages.length === 0) await service.saveSelection(input);
    if (snapshot.agentCitations.length === 0) {
      await service.saveAgentCitation({ ...input, claimText: "TS fixture claim" });
    }
  }

  if (options.second) {
    secondId = await itemIdFor(`${base}-2`);
    if (!secondId) throw new Error("seed second item failed");
  }

  if (options.deleteProposal) {
    if (!mainId) throw new Error("delete proposal seed needs the main item");
    let tag = (await service.listTags()).find(
      (candidate) => candidate.name === PROPOSAL_TAG_NAME,
    );
    if (!tag) {
      tag = (await service.createTag({ name: "Macos Proposal Tag" })).tag;
      await service.assignTag({ tagId: tag.id, resourceId: mainId });
    }
    const open = await service.listTagDeleteProposals();
    if (!open.some((proposal) => proposal.tagId === tag.id)) {
      const submitted = await service.submitTask({
        kind: "discover_relations",
        agentId: "pi",
        provider: "magpie",
        modelId: "test-model",
        language: "en",
        idempotencyKey: `relations:macos-proposal-${Date.now()}`,
        contentId: mainId,
      });
      await service.startTask({ taskId: submitted.task.id });
      await service.completeRelationsTask({
        taskId: submitted.task.id,
        proposals: [],
        tagOperations: [
          {
            kind: "delete-proposal",
            name: PROPOSAL_TAG_NAME,
            reason: PROPOSAL_REASON,
          },
        ],
      });
    }
  }

  if (options.longTitle) {
    const longId = await itemIdFor(`${base}${LONG_TITLE_URL_SUFFIX}`);
    if (!longId) throw new Error("seed long-title item failed");
  }

  if (options.relation) {
    if (!mainId || !secondId) throw new Error("relation seed needs both items");
    const existing = await service.listRelations({ resourceId: mainId });
    if (!existing.some((relation) => relation.rationale === RELATION_RATIONALE)) {
      const mainSnapshot = await service.readerSnapshot(mainId);
      const secondSnapshot = await service.readerSnapshot(secondId);
      const mainBlock = mainSnapshot.blocks.find((b) => b.text.includes(QUOTE));
      const secondBlock = secondSnapshot.blocks.find((b) => b.text.includes(QUOTE));
      if (!mainBlock || !secondBlock) throw new Error("relation seed blocks missing quote");
      await service.suggestRelation({
        fromResourceId: mainId,
        toResourceId: secondId,
        relationType: "related",
        fromVersionId: mainSnapshot.versionId,
        toVersionId: secondSnapshot.versionId,
        rationale: RELATION_RATIONALE,
        citations: [
          {
            side: "from",
            versionId: mainSnapshot.versionId,
            blockId: mainBlock.id,
            quote: QUOTE,
            ...rangeOf(mainBlock, QUOTE),
            page: mainBlock.page,
          },
          {
            side: "to",
            versionId: secondSnapshot.versionId,
            blockId: secondBlock.id,
            quote: QUOTE,
            ...rangeOf(secondBlock, QUOTE),
            page: secondBlock.page,
          },
        ],
      });
    }
  }
}
