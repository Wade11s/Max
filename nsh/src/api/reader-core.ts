import { ReaderCore } from "reader-core";
import type {
  AgentCitationInput,
  CaptureOutcome,
  CitationAnchor,
  ItemSummary,
  OpenReport,
  ReaderSnapshot,
  SelectionInput,
  SelectionOutcome,
} from "./types";

type BridgeAnchor = Awaited<
  ReturnType<typeof ReaderCore.saveSelection>
>["anchor"];

const normalizeAnchor = (value: BridgeAnchor): CitationAnchor => ({
  ...value,
  page: value.page ?? null,
});

export const open = (dataDir: string): Promise<OpenReport> =>
  ReaderCore.open(dataDir);

export const captureUrl = (rawUrl: string): Promise<CaptureOutcome> =>
  ReaderCore.captureUrl(rawUrl);

export const capturePdf = (
  bytes: Uint8Array,
  fileName: string,
): Promise<CaptureOutcome> => ReaderCore.capturePdf(bytes, fileName);

export const listItems = (): Promise<ItemSummary[]> => ReaderCore.listItems();

export const readerSnapshot = async (
  itemId: string,
): Promise<ReaderSnapshot> => {
  const snapshot = await ReaderCore.readerSnapshot(itemId);
  return {
    ...snapshot,
    blocks: snapshot.blocks.map((block) => ({
      ...block,
      page: block.page ?? null,
    })),
    passages: snapshot.passages.map(normalizeAnchor),
    agentCitations: snapshot.agentCitations.map(normalizeAnchor),
  };
};

export const saveSelection = async (
  input: SelectionInput,
): Promise<SelectionOutcome> => {
  const outcome = await ReaderCore.saveSelection(input);
  return { ...outcome, anchor: normalizeAnchor(outcome.anchor) };
};

export const saveAgentCitation = async (
  input: AgentCitationInput,
): Promise<SelectionOutcome> => {
  const outcome = await ReaderCore.saveAgentCitation(input);
  return { ...outcome, anchor: normalizeAnchor(outcome.anchor) };
};

export const retryVersion = (itemId: string): Promise<CaptureOutcome> =>
  ReaderCore.retryVersion(itemId);
