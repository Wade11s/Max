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
import type {
  AssignTagInput,
  AssignTagOutcome,
  CreateTagInput,
  CreateTagOutcome,
  DeleteTagInput,
  DismissRelationInput,
  ListRelationCitationsInput,
  ListRelationDismissalsInput,
  ListRelationsInput,
  ListTagAssignmentsInput,
  ListTagsInput,
  MergeTagsInput,
  MergeTagsOutcome,
  PinRelationInput,
  Relation,
  RelationCitation,
  RelationDismissal,
  RenameTagInput,
  SuggestRelationInput,
  SuggestRelationOutcome,
  Tag,
  TagAssignment,
  TagAudit,
  TagMerge,
  UnassignTagInput,
  UndoTagMergeInput,
} from "../core/types";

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

export const todaySnapshot = async (): Promise<TodaySnapshot> =>
  (await ensureService()).todaySnapshot();

export const moveTodayItem = async (
  itemId: string,
  delta: -1 | 1,
): Promise<TodaySnapshot> => (await ensureService()).moveTodayItem(itemId, delta);

export const hideTodayItem = async (
  itemId: string,
): Promise<TodaySnapshot> => (await ensureService()).hideTodayItem(itemId);

export const unhideTodayItem = async (
  itemId: string,
): Promise<TodaySnapshot> => (await ensureService()).unhideTodayItem(itemId);

export const timelineSnapshot = async (
  mode: "acquisition" | "completion",
  weeks?: number,
  cursor?: string,
): Promise<TimelineSnapshot> =>
  (await ensureService()).timelineSnapshot(mode, weeks, cursor);

export const insightsSnapshot = async (): Promise<InsightsSnapshot> =>
  (await ensureService()).insightsSnapshot();

export const saveNote = async (input: SaveNoteInput): Promise<Note> =>
  (await ensureService()).saveNote(input);

export const notesSnapshot = async (
  contentId: string,
): Promise<NotesSnapshot> => (await ensureService()).notesSnapshot(contentId);

export const linkNoteToPassage = async (
  input: LinkNoteInput,
): Promise<NotesSnapshot> => (await ensureService()).linkNoteToPassage(input);

// Tag types live in the pure TS core until the shell boundary in
// ./types gains the matching shapes; re-export them here so callers
// only need this module.
export type {
  AssignTagInput,
  AssignTagOutcome,
  CreateTagInput,
  CreateTagOutcome,
  DeleteTagInput,
  ListTagAssignmentsInput,
  ListTagsInput,
  MergeTagsInput,
  MergeTagsOutcome,
  RenameTagInput,
  Tag,
  TagAlias,
  TagAssignment,
  TagAudit,
  TagMerge,
  TagOrigin,
  UnassignTagInput,
  UndoTagMergeInput,
} from "../core/types";

export const createTag = async (
  input: CreateTagInput,
): Promise<CreateTagOutcome> => (await ensureService()).createTag(input);

export const renameTag = async (
  input: RenameTagInput,
): Promise<Tag> => (await ensureService()).renameTag(input);

export const assignTag = async (
  input: AssignTagInput,
): Promise<AssignTagOutcome> => (await ensureService()).assignTag(input);

export const unassignTag = async (
  input: UnassignTagInput,
): Promise<void> => (await ensureService()).unassignTag(input);

export const mergeTags = async (
  input: MergeTagsInput,
): Promise<MergeTagsOutcome> => (await ensureService()).mergeTags(input);

export const undoTagMerge = async (
  input: UndoTagMergeInput,
): Promise<TagMerge> => (await ensureService()).undoTagMerge(input);

export const deleteTag = async (
  input: DeleteTagInput,
): Promise<void> => (await ensureService()).deleteTag(input);

export const listTags = async (
  input: ListTagsInput = {},
): Promise<Tag[]> => (await ensureService()).listTags(input);

export const getTag = async (tagId: string): Promise<Tag> =>
  (await ensureService()).getTag(tagId);

export const getTagByName = async (name: string): Promise<Tag | null> =>
  (await ensureService()).getTagByName(name);

export const listTagAssignments = async (
  input: ListTagAssignmentsInput = {},
): Promise<TagAssignment[]> =>
  (await ensureService()).listTagAssignments(input);

export const listTagMerges = async (): Promise<TagMerge[]> =>
  (await ensureService()).listTagMerges();

export const listTagAuditRows = async (): Promise<TagAudit[]> =>
  (await ensureService()).listTagAuditRows();

// Relation types live in the pure TS core until the shell boundary
// in ./types gains the matching shapes; re-export them here so
// callers only need this module.
export type {
  DismissRelationInput,
  ListRelationCitationsInput,
  ListRelationDismissalsInput,
  ListRelationsInput,
  PinRelationInput,
  Relation,
  RelationCitation,
  RelationCitationInput,
  RelationDismissal,
  RelationEvidenceSide,
  RelationOrigin,
  RelationStatus,
  RelationType,
  SuggestRelationInput,
  SuggestRelationOutcome,
} from "../core/types";

export const suggestRelation = async (
  input: SuggestRelationInput,
): Promise<SuggestRelationOutcome> => (await ensureService()).suggestRelation(input);

export const pinRelation = async (
  input: PinRelationInput,
): Promise<Relation> => (await ensureService()).pinRelation(input);

export const dismissRelation = async (
  input: DismissRelationInput,
): Promise<RelationDismissal> => (await ensureService()).dismissRelation(input);

export const getRelation = async (relationId: string): Promise<Relation> =>
  (await ensureService()).getRelation(relationId);

export const listRelations = async (
  input: ListRelationsInput,
): Promise<Relation[]> => (await ensureService()).listRelations(input);

export const listRelationCitations = async (
  input: ListRelationCitationsInput,
): Promise<RelationCitation[]> => (await ensureService()).listRelationCitations(input);

export const listRelationDismissals = async (
  input: ListRelationDismissalsInput,
): Promise<RelationDismissal[]> => (await ensureService()).listRelationDismissals(input);
