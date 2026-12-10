import { ReaderService } from "../core/service";
import { CoreError } from "../core/types";
import type {
  AgentCitationInput,
  CaptureOutcome,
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
  TodaySnapshot,
} from "./types";

let service: ReaderService | null = null;
let opening: Promise<ReaderService> | null = null;
let openingDir: string | null = null;
let openedDir: string | null = null;
let openedReport: OpenReport | null = null;

const startService = (dataDir: string): Promise<ReaderService> => {
  const activeDir = openedDir ?? openingDir;
  if (activeDir !== null && activeDir !== dataDir) {
    return Promise.reject(
      CoreError.conflict(
        `ReaderCore is already open for ${activeDir}; refusing to switch to ${dataDir}`,
      ),
    );
  }
  if (service !== null && openedDir === dataDir) return Promise.resolve(service);
  if (opening !== null) return opening;
  openingDir = dataDir;
  const candidate = new ReaderService();
  const pending = (async () => {
    const report = await candidate.open(dataDir);
    service = candidate;
    openedDir = dataDir;
    openedReport = report;
    return candidate;
  })();
  opening = pending;
  pending.then(
    () => {
      if (opening === pending) {
        opening = null;
        openingDir = null;
      }
    },
    () => {
      if (opening === pending) {
        opening = null;
        openingDir = null;
      }
      if (service === candidate) {
        service = null;
        openedDir = null;
        openedReport = null;
      }
    },
  );
  return pending;
};

const ensureService = async (): Promise<ReaderService> => {
  if (service !== null && service.isOpen) return service;
  if (opening !== null) return opening;
  const envDir = (
    globalThis as unknown as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.MAX_READER_DATA_DIR;
  if (envDir !== undefined && envDir !== "") {
    return startService(envDir);
  }
  throw CoreError.invalid("ReaderCore.open must succeed before other calls");
};

const notImplemented =
  (name: string) =>
  async (..._args: unknown[]): Promise<never> => {
    await ensureService();
    throw CoreError.notImplemented(
      `${name} is not implemented in the pure TypeScript slice 1 service`,
    );
  };

export const open = async (dataDir: string): Promise<OpenReport> => {
  await startService(dataDir);
  if (openedReport === null) {
    throw CoreError.store("ReaderCore open completed without a report");
  }
  return openedReport;
};

export const captureUrl = async (
  rawUrl: string,
): Promise<CaptureOutcome> => (await ensureService()).captureUrl(rawUrl);

export const capturePdf = async (
  bytes: Uint8Array,
  fileName: string,
): Promise<CaptureOutcome> =>
  (await ensureService()).capturePdf(bytes, fileName);

export const listItems = async (): Promise<ItemSummary[]> =>
  (await ensureService()).listItems();

export const readerSnapshot = async (
  itemId: string,
): Promise<ReaderSnapshot> => (await ensureService()).readerSnapshot(itemId);

export const saveSelection = async (
  input: SelectionInput,
): Promise<SelectionOutcome> => (await ensureService()).saveSelection(input);

export const saveAgentCitation = async (
  input: AgentCitationInput,
): Promise<SelectionOutcome> =>
  (await ensureService()).saveAgentCitation(input);

export const retryVersion = async (
  itemId: string,
): Promise<CaptureOutcome> => (await ensureService()).retryVersion(itemId);

export const readingCommand = async (
  input: ReadingCommandInput,
): Promise<ReaderSnapshot> => (await ensureService()).readingCommand(input);

export const todaySnapshot = notImplemented(
  "todaySnapshot",
) as () => Promise<TodaySnapshot>;

export const moveTodayItem = notImplemented(
  "moveTodayItem",
) as (itemId: string, delta: -1 | 1) => Promise<TodaySnapshot>;

export const hideTodayItem = notImplemented(
  "hideTodayItem",
) as (itemId: string) => Promise<TodaySnapshot>;

export const unhideTodayItem = notImplemented(
  "unhideTodayItem",
) as (itemId: string) => Promise<TodaySnapshot>;

export const timelineSnapshot = notImplemented(
  "timelineSnapshot",
) as (
  mode: "acquisition" | "completion",
  weeks?: number,
  cursor?: string,
) => Promise<TimelineSnapshot>;

export const insightsSnapshot = notImplemented(
  "insightsSnapshot",
) as () => Promise<InsightsSnapshot>;

export const saveNote = notImplemented("saveNote") as (
  input: SaveNoteInput,
) => Promise<Note>;

export const notesSnapshot = notImplemented("notesSnapshot") as (
  contentId: string,
) => Promise<NotesSnapshot>;

export const linkNoteToPassage = notImplemented("linkNoteToPassage") as (
  input: LinkNoteInput,
) => Promise<NotesSnapshot>;
