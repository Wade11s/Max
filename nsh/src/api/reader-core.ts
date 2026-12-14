import { ReaderService } from "../core/service";
import { CoreError } from "../core/types";
import type {
  AgentCitationInput,
  CaptureOutcome,
  InsightsSnapshot,
  ItemSummary,
  LinkNoteInput,
  Note,
  NotesOverview,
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
  AgentCitationInputAnchor,
  AgentTask,
  AssignTagInput,
  AssignTagOutcome,
  CancelTaskInput,
  ChatMessage,
  CompleteChatTaskInput,
  CompleteChatTaskOutcome,
  CompleteRelationsTaskInput,
  CompleteRelationsTaskOutcome,
  CompleteSummaryTaskInput,
  CompleteSummaryTaskOutcome,
  ConfirmTagDeleteProposalInput,
  CreateTagInput,
  CreateTagOutcome,
  DeleteTagInput,
  DismissRelationInput,
  FailTaskInput,
  ListChatMessagesInput,
  ListItemsInput,
  ListRelationCitationsInput,
  ListRelationDismissalsInput,
  ListRelationsInput,
  ListSummariesInput,
  ListTagAssignmentsInput,
  ListTagDeleteProposalsInput,
  ListTagsInput,
  ListTasksInput,
  MergeTagsInput,
  MergeTagsOutcome,
  PinRelationInput,
  ReconcileTasksOutcome,
  SaveSavedViewInput,
  SaveSavedViewOutcome,
  SavedView,
  SetSavedViewPinnedInput,
  DeleteSavedViewInput,
  SettingRecord,
  AgentSettings,
  SetDefaultAgentInput,
  RegenerateTaskInput,
  Relation,
  RelationCitation,
  RelationDismissal,
  RenameTagInput,
  StartTaskInput,
  StreamTaskTextInput,
  SubmitTaskInput,
  SubmitTaskOutcome,
  SuggestRelationInput,
  SuggestRelationOutcome,
  Summary,
  SummaryClaimInput,
  Tag,
  TagAssignment,
  TagAudit,
  TagDeleteProposal,
  TagMerge,
  TaskKind,
  TaskState,
  UnassignTagInput,
  UndoTagMergeInput,
} from "../core/types";
import { AgentTaskRunner } from "../agent/runner";
import type {
  AgentRunCallOptions,
  AgentRunOutcome,
  AgentRunRequest,
  AgentRunnerOptions,
} from "../agent/runner";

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
  contentType?: string,
): Promise<CaptureOutcome> =>
  (await ensureService()).captureUrl(rawUrl, contentType);

export const capturePdf = async (
  bytes: Uint8Array,
  fileName: string,
): Promise<CaptureOutcome> =>
  (await ensureService()).capturePdf(bytes, fileName);

export const listItems = async (
  filter: ListItemsInput = {},
): Promise<ItemSummary[]> => (await ensureService()).listItems(filter);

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

export const dismissRecommendation = async (
  recommendationId: string,
): Promise<TodaySnapshot> => (await ensureService()).dismissRecommendation(recommendationId);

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

export const notesOverview = async (): Promise<NotesOverview> =>
  (await ensureService()).notesOverview();

export const linkNoteToPassage = async (
  input: LinkNoteInput,
): Promise<NotesSnapshot> => (await ensureService()).linkNoteToPassage(input);

// Tag types are re-exported so callers need only this module.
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

export type {
  ConfirmTagDeleteProposalInput,
  ListTagDeleteProposalsInput,
} from "../core/types";

export const listTagDeleteProposals = async (
  input: ListTagDeleteProposalsInput = {},
): Promise<TagDeleteProposal[]> =>
  (await ensureService()).listTagDeleteProposals(input);

export const confirmTagDeleteProposal = async (
  input: ConfirmTagDeleteProposalInput,
): Promise<Tag> => (await ensureService()).confirmTagDeleteProposal(input);

// Relation types are re-exported so callers need only this module.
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
  RelationProposalInput,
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

// Agent task types are re-exported so callers need only this module.
export type {
  AgentCitationInputAnchor,
  AgentTask,
  CancelTaskInput,
  ChatMessage,
  CompleteChatTaskInput,
  CompleteChatTaskOutcome,
  CompleteRelationsTaskInput,
  CompleteRelationsTaskOutcome,
  CompleteSummaryTaskInput,
  CompleteSummaryTaskOutcome,
  FailTaskInput,
  ListChatMessagesInput,
  ListSummariesInput,
  ListTasksInput,
  ReconcileTasksOutcome,
  RegenerateTaskInput,
  StartTaskInput,
  StreamTaskTextInput,
  SubmitTaskInput,
  SubmitTaskOutcome,
  Summary,
  SummaryClaimInput,
  TaskKind,
  TaskState,
} from "../core/types";

export const submitTask = async (
  input: SubmitTaskInput,
): Promise<SubmitTaskOutcome> => (await ensureService()).submitTask(input);

export const regenerateTask = async (
  input: RegenerateTaskInput,
): Promise<SubmitTaskOutcome> => (await ensureService()).regenerateTask(input);

export const startTask = async (
  input: StartTaskInput,
): Promise<AgentTask> => (await ensureService()).startTask(input);

export const streamTaskText = async (
  input: StreamTaskTextInput,
): Promise<AgentTask> => (await ensureService()).streamTaskText(input);

export const cancelTask = async (
  input: CancelTaskInput,
): Promise<AgentTask> => (await ensureService()).cancelTask(input);

export const failTask = async (
  input: FailTaskInput,
): Promise<AgentTask> => (await ensureService()).failTask(input);

export const completeSummaryTask = async (
  input: CompleteSummaryTaskInput,
): Promise<CompleteSummaryTaskOutcome> => (await ensureService()).completeSummaryTask(input);

export const completeChatTask = async (
  input: CompleteChatTaskInput,
): Promise<CompleteChatTaskOutcome> => (await ensureService()).completeChatTask(input);

export const completeRelationsTask = async (
  input: CompleteRelationsTaskInput,
): Promise<CompleteRelationsTaskOutcome> =>
  (await ensureService()).completeRelationsTask(input);

export const getTask = async (taskId: string): Promise<AgentTask> =>
  (await ensureService()).getTask(taskId);

export const listTasks = async (
  input: ListTasksInput = {},
): Promise<AgentTask[]> => (await ensureService()).listTasks(input);

export const getSummary = async (resourceId: string): Promise<Summary> =>
  (await ensureService()).getSummary(resourceId);

export const listSummaries = async (
  input: ListSummariesInput,
): Promise<Summary[]> => (await ensureService()).listSummaries(input);

export const listChatMessages = async (
  input: ListChatMessagesInput,
): Promise<ChatMessage[]> => (await ensureService()).listChatMessages(input);

export const saveSummaryToNote = async (
  resourceId: string,
  confirmed: boolean,
): Promise<Note> => (await ensureService()).saveSummaryToNote(resourceId, confirmed);
export const saveChatToNote = async (
  messageId: string,
  confirmed: boolean,
): Promise<Note> => (await ensureService()).saveChatToNote(messageId, confirmed);

export const reconcileTasks = async (): Promise<ReconcileTasksOutcome> =>
  (await ensureService()).reconcileTasks();

export const listSavedViews = async (): Promise<SavedView[]> =>
  (await ensureService()).listSavedViews();
export const saveSavedView = async (
  input: SaveSavedViewInput,
): Promise<SaveSavedViewOutcome> => (await ensureService()).saveSavedView(input);
export const setSavedViewPinned = async (
  input: SetSavedViewPinnedInput,
): Promise<SavedView> => (await ensureService()).setSavedViewPinned(input);
export const deleteSavedView = async (
  input: DeleteSavedViewInput,
): Promise<void> => (await ensureService()).deleteSavedView(input);
export const listSettings = async (): Promise<SettingRecord[]> =>
  (await ensureService()).listSettings();
export const setStaleDays = async (days: number): Promise<number> =>
  (await ensureService()).setStaleDays(days);
export const agentSettings = async (): Promise<AgentSettings> =>
  (await ensureService()).agentSettings();
export const acknowledgeAgentProvider = async (
  confirmed: boolean,
): Promise<AgentSettings> => (await ensureService()).acknowledgeAgentProvider(confirmed);
export const setDefaultAgent = async (
  input: SetDefaultAgentInput,
): Promise<AgentSettings> => (await ensureService()).setDefaultAgent(input);

// Provider adapters are re-exported so the shell and live probes use the
// same task module.
export { runPiTask } from "../agent/pi";
export { runFxTask } from "../agent/fx";
export { spawnTransportFactory } from "../agent/spawn-transport";
export { AgentAdapterError } from "../agent/types";
export type {
  AgentErrorCode,
  AgentEvent,
  AgentEventSink,
  AgentRunOptions,
  AgentRunResult,
  AgentTaskInput,
  LineTransport,
  SpawnExit,
  TransportFactory,
  TransportRequest,
} from "../agent/types";

// One live attempt per task, run through the same service singleton the task
// operations above use. Callers pass the captured, bounded prompt context;
// adapters spawn through their injected transport or the real NSH process.
export type RunAgentTaskInput = AgentRunRequest & AgentRunCallOptions;

export type AgentTaskApi = {
  run(input: RunAgentTaskInput): Promise<AgentRunOutcome>;
  cancel(taskId: string): Promise<AgentTask>;
  reconcile(): Promise<AgentTask[]>;
};

export type {
  AgentAdapterSeams,
  AgentRunCallOptions,
  AgentRunOutcome,
  AgentRunRequest,
  AgentStreamCallbacks,
  AgentTaskStore,
} from "../agent/runner";
export type {
  AgentSourceBlock,
  ParsedAgentResult,
} from "../agent/output";
export type {
  PromptCandidate,
  PromptContext,
  PromptNote,
  PromptSelection,
  PromptTagTarget,
  PromptTurn,
} from "../agent/prompts";

// The same API bound to an explicit service, for tests and alternate hosts;
// the wrappers below bind it to the open reader instead.
export const createAgentTaskApi = (options: AgentRunnerOptions): AgentTaskApi => {
  const runner = new AgentTaskRunner(options);
  return {
    run: (input) => {
      const {
        regenerate,
        signal,
        cwd,
        agentDir,
        homeDir,
        binary,
        onTextDelta,
        onStreamedReply,
        ...request
      } = input;
      return runner.run(request, {
        regenerate,
        signal,
        cwd,
        agentDir,
        homeDir,
        binary,
        onTextDelta,
        onStreamedReply,
      });
    },
    cancel: (taskId) => runner.cancel(taskId),
    reconcile: () => runner.reconcile(),
  };
};

let agentTaskApi: AgentTaskApi | null = null;
let agentTaskApiService: ReaderService | null = null;

const ensureAgentTaskApi = async (): Promise<AgentTaskApi> => {
  const active = await ensureService();
  if (agentTaskApi === null || agentTaskApiService !== active) {
    agentTaskApi = createAgentTaskApi({ service: active, dataDir: openedDir ?? undefined });
    agentTaskApiService = active;
  }
  return agentTaskApi;
};

export const runAgentTask = async (
  input: RunAgentTaskInput,
): Promise<AgentRunOutcome> => (await ensureAgentTaskApi()).run(input);

export const cancelAgentTask = async (taskId: string): Promise<AgentTask> =>
  (await ensureAgentTaskApi()).cancel(taskId);

// Returns the tasks reconciliation marked interrupted, unlike reconcileTasks
// above, which returns the service outcome for the same step.
export const reconcileAgentTasks = async (): Promise<AgentTask[]> =>
  (await ensureAgentTaskApi()).reconcile();
