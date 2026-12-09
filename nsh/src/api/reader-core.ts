import { ReaderCore } from "reader-core";
import type {
  AgentCitationInput,
  CaptureOutcome,
  CitationAnchor,
  InsightsSnapshot,
  ItemSummary,
  LinkNoteInput,
  Note,
  NotesSnapshot,
  OpenReport,
  ReaderSnapshot,
  ReadingCommandInput,
  SaveNoteInput,
  SelectionInput,
  SelectionOutcome,
  TimelineSnapshot,
  TodayEntry,
  TodaySnapshot,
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
  return normalizeReaderSnapshot(snapshot);
};

type BridgeReaderSnapshot = Awaited<
  ReturnType<typeof ReaderCore.readerSnapshot>
>;

const normalizeReaderSnapshot = (
  snapshot: BridgeReaderSnapshot,
): ReaderSnapshot => ({
  ...snapshot,
  blocks: snapshot.blocks.map((block) => ({
    ...block,
    page: block.page ?? null,
  })),
  passages: snapshot.passages.map(normalizeAnchor),
  agentCitations: snapshot.agentCitations.map(normalizeAnchor),
});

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

export const readingCommand = async (
  input: ReadingCommandInput,
): Promise<ReaderSnapshot> => {
  const snapshot = await ReaderCore.readingCommand(input);
  return normalizeReaderSnapshot(snapshot);
};

type BridgeTodaySnapshot = Awaited<ReturnType<typeof ReaderCore.todaySnapshot>>;
type BridgeTodayEntry = BridgeTodaySnapshot["entries"][number];

const normalizeTodayEntry = (entry: BridgeTodayEntry): TodayEntry => ({
  ...entry,
  recommendationId: entry.recommendationId ?? null,
});

const normalizeTodaySnapshot = (
  snapshot: BridgeTodaySnapshot,
): TodaySnapshot => ({
  ...snapshot,
  entries: snapshot.entries.map(normalizeTodayEntry),
  hidden: snapshot.hidden.map(normalizeTodayEntry),
  recommendations: snapshot.recommendations.map(normalizeTodayEntry),
});

export const todaySnapshot = async (): Promise<TodaySnapshot> => {
  const snapshot = await ReaderCore.todaySnapshot();
  return normalizeTodaySnapshot(snapshot);
};

export const moveTodayItem = async (
  itemId: string,
  delta: -1 | 1,
): Promise<TodaySnapshot> => {
  const snapshot = await ReaderCore.moveTodayItem(itemId, delta);
  return normalizeTodaySnapshot(snapshot);
};

export const hideTodayItem = async (
  itemId: string,
): Promise<TodaySnapshot> => {
  const snapshot = await ReaderCore.hideTodayItem(itemId);
  return normalizeTodaySnapshot(snapshot);
};

export const unhideTodayItem = async (
  itemId: string,
): Promise<TodaySnapshot> => {
  const snapshot = await ReaderCore.unhideTodayItem(itemId);
  return normalizeTodaySnapshot(snapshot);
};

export const timelineSnapshot = async (
  mode: "acquisition" | "completion",
  weeks?: number,
  cursor?: string,
): Promise<TimelineSnapshot> => {
  const snapshot = await ReaderCore.timelineSnapshot(mode, weeks ?? 8, cursor);
  if (snapshot.mode !== mode) {
    throw new Error(`Timeline mode mismatch: ${snapshot.mode}`);
  }
  return { ...snapshot, mode, nextCursor: snapshot.nextCursor ?? null };
};

export const insightsSnapshot = (): Promise<InsightsSnapshot> =>
  ReaderCore.insightsSnapshot();

type BridgeNotesSnapshot = Awaited<ReturnType<typeof ReaderCore.notesSnapshot>>;

const normalizeNotesSnapshot = (
  snapshot: BridgeNotesSnapshot,
): NotesSnapshot => ({
  ...snapshot,
  links: snapshot.links.map((link) => ({ ...link, page: link.page ?? null })),
});

export const saveNote = (input: SaveNoteInput): Promise<Note> =>
  ReaderCore.saveNote(input);

export const notesSnapshot = async (contentId: string): Promise<NotesSnapshot> => {
  const snapshot = await ReaderCore.notesSnapshot(contentId);
  return normalizeNotesSnapshot(snapshot);
};

export const linkNoteToPassage = async (
  input: LinkNoteInput,
): Promise<NotesSnapshot> => {
  const snapshot = await ReaderCore.linkNoteToPassage(input);
  return normalizeNotesSnapshot(snapshot);
};
