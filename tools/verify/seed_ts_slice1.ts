import { ReaderService } from "../../nsh/src/core/service";

const dataDir = process.env.MAX_READER_DATA_DIR;
const fixture = process.env.MAX_READER_FIXTURE_URL ?? "http://127.0.0.1:8934/article";
if (!dataDir) throw new Error("MAX_READER_DATA_DIR is required");

const service = new ReaderService();
await service.open(dataDir);
const captured = await service.captureUrl(fixture);
const snapshot = await service.readerSnapshot(captured.item.id);
const block = snapshot.blocks[0];
if (!block) throw new Error("captured fixture has no Reader blocks");
const marker = "citation target";
const index = block.text.indexOf(marker);
if (index < 0) throw new Error("citation target missing from fixture");
const startRune = block.startRune + Array.from(block.text.slice(0, index)).length;
const input = {
  itemId: captured.item.id,
  versionId: snapshot.versionId,
  blockId: block.id,
  startRune,
  endRune: startRune + Array.from(marker).length,
};
const selection = await service.saveSelection(input);
const citation = await service.saveAgentCitation({ ...input, claimText: "TS fixture claim" });
console.log(JSON.stringify({
  itemId: captured.item.id,
  versionId: snapshot.versionId,
  generation: captured.ordinal,
  selection: selection.anchor,
  citation: citation.anchor,
}));
