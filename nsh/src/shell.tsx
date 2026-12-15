import { effect, keymap, Picker, Scroll, signal, View, windowSize, type ViewRef } from "nsh";
import type { InputRef } from "nsh-longbridge";
import { Text } from "./ui/Text";
import { Menu, titleBar } from "nsh/desktop";
import { homedir } from "os";
import { sha256Hex } from "./core/hash";
import {
  assignTag,
  agentSettings as fetchAgentSettings,
  acknowledgeAgentProvider,
  setDefaultAgent,
  runAgentTask,
  cancelAgentTask,
  reconcileAgentTasks,
  listSummaries,
  listChatMessages,
  listTasks,
  saveSummaryToNote,
  saveChatToNote,
  capturePdf,
  captureUrl,
  confirmTagDeleteProposal,
  retryVersion,
  createTag,
  deleteTag,
  dismissRecommendation,
  dismissRelation,
  hideTodayItem,
  insightsSnapshot as fetchInsights,
  listItems,
  listSavedViews,
  saveSavedView,
  setSavedViewPinned,
  deleteSavedView,
  listRelationCitations,
  listRelations,
  listTagAssignments,
  listTagAuditRows,
  listTagDeleteProposals,
  listTagMerges,
  listTags,
  linkNoteToPassage,
  mergeTags,
  moveTodayItem,
  notesSnapshot as fetchNotes,
  notesOverview as fetchNotesOverview,
  open as openReaderCore,
  pinRelation,
  readingCommand,
  readerSnapshot,
  renameTag,
  saveAgentCitation,
  saveNote,
  saveSelection,
  suggestRelation,
  timelineSnapshot as fetchTimeline,
  todaySnapshot as fetchToday,
  unassignTag,
  undoTagMerge as undoStoredTagMerge,
  unhideTodayItem,
} from "./api/reader-core";
import type {
  AgentSettings,
  AgentTask,
  Summary,
  ChatMessage,
  TaskKind,
  CitationAnchor,
  InsightsSnapshot,
  ItemSummary,
  ListItemsInput,
  SavedView,
  Note,
  NotesOverview,
  NotesSnapshot,
  ReaderSnapshot,
  ReadingCommandInput,
  Relation,
  RelationCitation,
  RelationType,
  Tag,
  TagAssignment,
  TagDeleteProposal,
  TimelineSnapshot,
  TodaySnapshot,
} from "./api/types";
import { isTagActive, LIBRARY_PAGE_SIZE } from "./api/types";
import type { TagAudit, TagMerge } from "./core/types";
import { Button, Sheet, SheetContent } from "nsh-longbridge";
import { RowButton } from "./ui/RowButton";
import { AgentPanel, AgentView } from "./views/AgentPanel";
import { Dialog } from "./ui/Dialog";
import { Field } from "./ui/Field";
import { Icon, type NavIconName } from "./ui/Icon";
import { DetailPane } from "./views/DetailPane";
import { InsightsView } from "./views/InsightsView";
import { InboxView } from "./views/InboxView";
import { LibraryControls } from "./views/LibraryControls";
import { LibraryView } from "./views/LibraryView";
import { NotesOverviewView } from "./views/NotesOverviewView";
import { ReaderPane } from "./views/ReaderPane";
import { ReadingControls } from "./views/ReadingControls";
import type { RelationsPanelProps } from "./views/RelationsPanel";
import type { TagsPanelProps } from "./views/TagsPanel";
import { TimelineView, type TimelineMode } from "./views/TimelineView";
import { TodayView } from "./views/TodayView";
import { SearchField } from "./ui/SearchField";
import { MicroLabel } from "./ui/Type";
import { NavRow } from "./ui/NavRow";
import type { InspectorTab } from "./ui/InspectorTabs";
import {
  segmentsForSelection,
  type PendingSegment,
} from "./views/reader-text";


const LEFT_PANE_WIDTH = 216;
const DETAIL_PANE_WIDTH = 344;
const WIDE_MIN_WIDTH = 1120;

const MISSING_DATA_DIR =
  "No data directory is available. Set MAX_READER_DATA_DIR or launch the app from a host with a data directory.";

const FIND_CONNECTIONS_MAX_CANDIDATES = 8;
const FIND_CONNECTIONS_MAX_BLOCKS = 20;

function resolveDataDir(): string | null {
  const fromEnv = process.env.MAX_READER_DATA_DIR;
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  return process.dataDir;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type ShellView = "library" | "today" | "inbox" | "timeline" | "notes" | "insights" | "agent";
type LibraryDisplay = "reader" | "cards";

function normalizeSnapshot(snapshot: ReaderSnapshot): ReaderSnapshot {
  const anchor = (value: CitationAnchor): CitationAnchor => ({
    ...value,
    page: value.page ?? null,
  });
  return {
    ...snapshot,
    blocks: snapshot.blocks.map((block) => ({ ...block, page: block.page ?? null })),
    passages: snapshot.passages.map(anchor),
    agentCitations: snapshot.agentCitations.map(anchor),
  };
}

function readingSuccess(input: ReadingCommandInput, next: ReaderSnapshot): string {
  switch (input.action) {
    case "open":
      return `Opened: ${next.item.title}`;
    case "progress":
      return `Progress saved: ${Math.round((input.progressBps ?? 0) / 100)}%`;
    case "finish":
      return `Finished: ${input.completionKind ?? "read"}`;
    case "reopen":
      return "Reopened";
    case "archive":
      return input.archived ? "Archived" : "Unarchived";
    case "shortlist":
      return input.shortlisted ? "Shortlisted" : "Removed from shortlist";
    case "plan":
      return input.plannedForMs != null ? "Planned for today" : "Plan cleared";
    case "triage":
      return "Triaged";
  }
}

function CaptureDialog(props: {
  open: () => boolean;
  value: () => string;
  error: () => string | null;
  busy: () => boolean;
  onOpenChange: (open: boolean) => void;
  onValue: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={props.open()}
      onOpenChange={props.onOpenChange}
      onClose={props.onClose}
      title="Capture a URL"
      description="Add an article to your library."
      testID="capture-dialog"
      footer={
        <>
          <Button
            variant="ghost"
            testID="capture-cancel-button"
            disabled={props.busy()}
            onPress={props.onCancel}
          >
            <Text>Cancel</Text>
          </Button>
          <Button
            variant="default"
            loading={props.busy()}
            disabled={props.busy()}
            testID="capture-submit-button"
            onPress={props.onSubmit}
          >
            <Text>Capture URL</Text>
          </Button>
        </>
      }
    >
      <Field
        label="URL"
        value={props.value()}
        onChange={props.onValue}
        error={props.error()}
        testID="capture-url-input"
        keyboardType="url"
        returnKeyType="done"
        onSubmit={props.onSubmit}
      />
    </Dialog>
  );
}

function BootError(props: { message: string; onRetry: () => void }) {
  return (
    <View class="flex-1 items-center justify-center gap-3 p-6">
      <Text role="header" class="text-base font-semibold text-foreground">
        Could not open your library
      </Text>
      <Text class="text-center text-body text-muted-foreground">
        {props.message}
      </Text>
      <Button
        variant="default"
        testID="retry-open-button"
        onPress={props.onRetry}
      >
        <Text>Try again</Text>
      </Button>
    </View>
  );
}

function NavigationButton(props: {
  label: string;
  icon?: NavIconName;
  testID: string;
  selected: boolean;
  count?: number;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  return <NavRow {...props} />;
}

export type ShellProps = {
  runAgentTask?: typeof runAgentTask;
};

export function Shell(props: ShellProps = {}) {
  const runTask = props.runAgentTask ?? runAgentTask;
  const items = signal<ItemSummary[]>([]);
  const libraryFilters = signal<ListItemsInput>({ sort: "newest" });
  const libraryOffset = signal(0);
  const libraryHasMore = signal(false);
  const libraryBusy = signal(false);
  const savedViews = signal<SavedView[]>([]);
  const savedViewName = signal("");
  const savedViewsBusy = signal(false);
  const savedViewsError = signal<string | null>(null);
  const agentSettings = signal<AgentSettings | null>(null);
  const agentSummary = signal<Summary | null>(null);
  const agentChat = signal<ChatMessage[]>([]);
  const agentTasks = signal<AgentTask[]>([]);
  const agentLanguage = signal<"zh-Hans" | "en">("zh-Hans");
  const agentQuestion = signal("");
  const agentStreamText = signal("");
  const agentBusy = signal(false);
  const agentError = signal<string | null>(null);
  let agentGeneration = 0;
  let agentPollTimer: ReturnType<typeof setInterval> | null = null;
  const selectedItemId = signal<string | null>(null);
  const snapshot = signal<ReaderSnapshot | null>(null);
  const snapshotLoading = signal(false);
  const bootError = signal<string | null>(null);
  const status = signal("");
  const captureOpen = signal(false);
  const captureValue = signal("");
  const captureError = signal<string | null>(null);
  const captureBusy = signal(false);
  const retryBusy = signal(false);
  const pendingSelection = signal<PendingSegment[] | null>(null);
  const savingSelection = signal(false);
  const activeCitation = signal<CitationAnchor | null>(null);
  const detailOpen = signal(false);
  const inspectorRequest = signal<{ tab: InspectorTab; serial: number } | null>(null);
  const inspectorTab = signal<InspectorTab>("summary");
  const notes = signal<NotesSnapshot | null>(null);
  const notesLoading = signal(false);
  const notesError = signal<string | null>(null);
  const noteEditorOpen = signal(false);
  const noteEditing = signal<Note | null>(null);
  const noteTitle = signal("");
  const noteMarkdown = signal("");
  const noteError = signal<string | null>(null);
  const noteBusy = signal(false);
  const noteLinkOnSave = signal(false);
  const allTags = signal<Tag[]>([]);
  const tagAssignments = signal<TagAssignment[]>([]);
  const tagDeleteProposals = signal<TagDeleteProposal[]>([]);
  const tagMerges = signal<TagMerge[]>([]);
  const tagAudit = signal<TagAudit[]>([]);
  const tagsLoading = signal(false);
  const tagsError = signal<string | null>(null);
  const tagsBusy = signal(false);
  const tagName = signal("");
  const renameTagId = signal<string | null>(null);
  const renameTagValue = signal("");
  const mergeSourceTagId = signal<string | null>(null);
  const deleteTagId = signal<string | null>(null);
  const relations = signal<Relation[]>([]);
  const relationCounts = signal<Record<string, number>>({});
  const relationCitations = signal<Record<string, RelationCitation[]>>({});
  const relationsLoading = signal(false);
  const relationsError = signal<string | null>(null);
  const relationsBusy = signal(false);
  const relationsFinding = signal(false);
  const relationTargetId = signal<string | null>(null);
  const relationType = signal<RelationType>("related");
  const relationRationale = signal("");
  const relationEvidence = signal("");
  const view = signal<ShellView>("library");
  const libraryDisplay = signal<LibraryDisplay>("reader");
  const inboxItems = signal<ItemSummary[]>([]);
  const inboxLoading = signal(false);
  const inboxError = signal<string | null>(null);
  const notesPage = signal<NotesOverview | null>(null);
  const notesPageLoading = signal(false);
  const notesPageError = signal<string | null>(null);
  const readingBusy = signal(false);
  const today = signal<TodaySnapshot | null>(null);
  const todayLoading = signal(false);
  const todayError = signal<string | null>(null);
  const todayBusy = signal(false);
  const timeline = signal<TimelineSnapshot | null>(null);
  const timelineMode = signal<TimelineMode>("acquisition");
  const timelineLoading = signal(false);
  const timelineError = signal<string | null>(null);
  const insights = signal<InsightsSnapshot | null>(null);
  const insightsLoading = signal(false);
  const insightsError = signal<string | null>(null);
  let todayVisited = false;
  let inboxVisited = false;
  let notesPageVisited = false;
  let timelineVisited = false;
  let insightsVisited = false;
  let inspectorRequestSerial = 0;

  let booting = false;
  let libraryRequest = 0;
  let snapshotGeneration = 0;
  let notesGeneration = 0;
  let tagsGeneration = 0;
  let relationsGeneration = 0;
  let relationCountsGeneration = 0;
  let surfaceView: ViewRef | null = null;
  let captureTrigger: ViewRef | null = null;
  let searchInput: InputRef | null = null;
  let newTagInput: InputRef | null = null;
  const blockViews = new Map<string, ViewRef>();

  const isWide = () => windowSize().width > WIDE_MIN_WIDTH;

  // One selected destination. Tags is a destination of its own, not a second
  // selected row on top of Library.
  const destination = (): ShellView | "tags" =>
    view() === "library" && inspectorTab() === "tags" ? "tags" : view();

  const loadNotes = async (): Promise<void> => {
    const contentId = selectedItemId();
    if (!contentId) {
      notes.set(null);
      return;
    }
    const generation = ++notesGeneration;
    notesLoading.set(true);
    notesError.set(null);
    try {
      const next = await fetchNotes(contentId);
      if (generation !== notesGeneration) return;
      notes.set(next);
    } catch (error) {
      if (generation !== notesGeneration) return;
      notesError.set(`Could not load notes: ${errorMessage(error)}`);
    } finally {
      if (generation === notesGeneration) notesLoading.set(false);
    }
  };

  const loadTags = async (): Promise<void> => {
    const contentId = selectedItemId();
    if (!contentId) {
      allTags.set([]);
      tagAssignments.set([]);
      tagDeleteProposals.set([]);
      tagMerges.set([]);
      tagAudit.set([]);
      return;
    }
    const generation = ++tagsGeneration;
    tagsLoading.set(true);
    tagsError.set(null);
    try {
      const [nextTags, nextAssignments, nextProposals, nextMerges, nextAudit] = await Promise.all([
        listTags(),
        listTagAssignments({ resourceId: contentId }),
        listTagDeleteProposals({ openOnly: true }),
        listTagMerges(),
        listTagAuditRows(),
      ]);
      if (generation !== tagsGeneration) return;
      allTags.set(nextTags.filter((tag) => isTagActive(tag)));
      tagAssignments.set(nextAssignments);
      tagDeleteProposals.set(nextProposals);
      tagMerges.set(nextMerges);
      tagAudit.set(nextAudit);
    } catch (error) {
      if (generation !== tagsGeneration) return;
      tagsError.set(`Could not load tags: ${errorMessage(error)}`);
    } finally {
      if (generation === tagsGeneration) tagsLoading.set(false);
    }
  };

  const loadRelations = async (): Promise<void> => {
    const contentId = selectedItemId();
    if (!contentId) {
      relations.set([]);
      relationCitations.set({});
      return;
    }
    const generation = ++relationsGeneration;
    relationsLoading.set(true);
    relationsError.set(null);
    try {
      const next = await listRelations({ resourceId: contentId });
      const entries = await Promise.all(
        next.map(async (relation) =>
          [
            relation.id,
            await listRelationCitations({ relationId: relation.id }),
          ] as const,
        ),
      );
      if (generation !== relationsGeneration) return;
      relations.set(next);
      relationCitations.set(Object.fromEntries(entries));
    } catch (error) {
      if (generation !== relationsGeneration) return;
      relationsError.set(`Could not load relations: ${errorMessage(error)}`);
    } finally {
      if (generation === relationsGeneration) relationsLoading.set(false);
    }
  };

  const activeAgentTask = (): AgentTask | null =>
    agentTasks().find((task) => task.state === "queued" || task.state === "running") ?? null;

  const loadAgent = async (): Promise<void> => {
    const contentId = selectedItemId();
    const generation = ++agentGeneration;
    if (!contentId) {
      agentSummary.set(null);
      agentChat.set([]);
      agentTasks.set([]);
      agentStreamText.set("");
      return;
    }
    try {
      const [settings, summaries, chat, tasks] = await Promise.all([
        fetchAgentSettings(),
        listSummaries({ contentId }),
        listChatMessages({ contentId }),
        listTasks({ contentId }),
      ]);
      if (generation !== agentGeneration || selectedItemId() !== contentId) return;
      agentSettings.set(settings);
      agentSummary.set(summaries[0] ?? null);
      agentChat.set(chat);
      agentTasks.set(tasks);
    } catch (error) {
      if (generation !== agentGeneration) return;
      agentError.set(`Could not load Agent state: ${errorMessage(error)}`);
    }
  };

  const stopAgentPolling = (): void => {
    if (agentPollTimer !== null) clearInterval(agentPollTimer);
    agentPollTimer = null;
  };

  const startAgentPolling = (): void => {
    stopAgentPolling();
    agentPollTimer = setInterval(() => void loadAgent(), 300);
    void loadAgent();
  };

  const reloadSnapshot = async (): Promise<void> => {
    const itemId = selectedItemId();
    if (!itemId) return;
    const generation = ++snapshotGeneration;
    snapshotLoading.set(true);
    try {
      const next = await readerSnapshot(itemId);
      if (generation !== snapshotGeneration) return;
      snapshot.set(next);
      void loadNotes();
      void loadTags();
      void loadRelations();
      void loadAgent();
    } catch (error) {
      if (generation !== snapshotGeneration) return;
      status.set(`Could not load this item: ${errorMessage(error)}`);
    } finally {
      if (generation === snapshotGeneration) snapshotLoading.set(false);
    }
  };

  const loadToday = async (): Promise<void> => {
    todayVisited = true;
    todayLoading.set(true);
    todayError.set(null);
    try {
      today.set(await fetchToday());
    } catch (error) {
      todayError.set(`Could not load Today: ${errorMessage(error)}`);
    } finally {
      todayLoading.set(false);
    }
  };

  const loadTimeline = async (cursor?: string): Promise<void> => {
    timelineVisited = true;
    timelineLoading.set(true);
    timelineError.set(null);
    const mode = timelineMode();
    try {
      const next =
        mode === "acquisition"
          ? await fetchTimeline("acquisition", 12)
          : await fetchTimeline("completion", 0, cursor);
      if (mode !== timelineMode()) return;
      if (cursor && timeline()) {
        const previous = timeline();
        timeline.set({
          ...next,
          weeks: previous?.weeks ?? next.weeks,
          history: [...(previous?.history ?? []), ...next.history],
        });
      } else {
        timeline.set(next);
      }
    } catch (error) {
      timelineError.set(`Could not load Timeline: ${errorMessage(error)}`);
    } finally {
      timelineLoading.set(false);
    }
  };

  const loadInsights = async (): Promise<void> => {
    insightsVisited = true;
    insightsLoading.set(true);
    insightsError.set(null);
    try {
      insights.set(await fetchInsights());
    } catch (error) {
      insightsError.set(`Could not load Insights: ${errorMessage(error)}`);
    } finally {
      insightsLoading.set(false);
    }
  };

  const loadRelationCounts = async (list: ItemSummary[]): Promise<void> => {
    const generation = ++relationCountsGeneration;
    const entries = await Promise.all(
      list.map(async (item) => [item.id, (await listRelations({ resourceId: item.id })).length] as const),
    );
    if (generation === relationCountsGeneration) relationCounts.set(Object.fromEntries(entries));
  };

  const loadInbox = async (): Promise<void> => {
    inboxVisited = true;
    inboxLoading.set(true);
    inboxError.set(null);
    try {
      inboxItems.set(await listItems({ triaged: false, sort: "newest" }));
    } catch (error) {
      inboxError.set(`Could not load Inbox: ${errorMessage(error)}`);
    } finally {
      inboxLoading.set(false);
    }
  };

  const loadNotesOverview = async (): Promise<void> => {
    notesPageVisited = true;
    notesPageLoading.set(true);
    notesPageError.set(null);
    try {
      notesPage.set(await fetchNotesOverview());
    } catch (error) {
      notesPageError.set(`Could not load Notes: ${errorMessage(error)}`);
    } finally {
      notesPageLoading.set(false);
    }
  };

  const refreshProjections = (): void => {
    if (todayVisited) void loadToday();
    if (inboxVisited) void loadInbox();
    if (notesPageVisited) void loadNotesOverview();
    if (timelineVisited) void loadTimeline();
    if (insightsVisited) void loadInsights();
  };

  let readingTail: Promise<void> = Promise.resolve();
  const runReadingCommand = (input: ReadingCommandInput): Promise<void> => {
    const execute = async (): Promise<void> => {
      const generation = ++snapshotGeneration;
      readingBusy.set(true);
      snapshotLoading.set(true);
      try {
        const next = normalizeSnapshot(await readingCommand(input));
        readingBusy.set(false);
        if (generation !== snapshotGeneration) return;
        snapshot.set(next);
        items.update((list) =>
          list.map((item) => (item.id === next.item.id ? next.item : item)),
        );
        status.set(readingSuccess(input, next));
        if (input.action === "open") {
          void loadNotes();
          void loadTags();
          void loadRelations();
          void loadAgent();
        }
        refreshProjections();
      } catch (error) {
        if (generation !== snapshotGeneration) return;
        status.set(`Could not update reading state: ${errorMessage(error)}`);
        await reloadSnapshot().catch(() => undefined);
      } finally {
        readingBusy.set(false);
        if (generation === snapshotGeneration) snapshotLoading.set(false);
      }
    };
    const result = readingTail.then(execute, execute);
    readingTail = result.catch(() => undefined);
    return result;
  };

  const selectItem = (itemId: string, explicit = false): void => {
    selectedItemId.set(itemId);
    agentGeneration += 1;
    agentSummary.set(null);
    agentChat.set([]);
    agentTasks.set([]);
    agentStreamText.set("");
    agentError.set(null);
    agentQuestion.set("");
    activeCitation.set(null);
    pendingSelection.set(null);
    notes.set(null);
    noteEditorOpen.set(false);
    noteError.set(null);
    tagsGeneration += 1;
    relationsGeneration += 1;
    tagsLoading.set(false);
    relationsLoading.set(false);
    tagsBusy.set(false);
    relationsBusy.set(false);
    relationsFinding.set(false);
    allTags.set([]);
    tagAssignments.set([]);
    tagDeleteProposals.set([]);
    tagMerges.set([]);
    tagAudit.set([]);
    tagsError.set(null);
    tagName.set("");
    renameTagId.set(null);
    renameTagValue.set("");
    mergeSourceTagId.set(null);
    deleteTagId.set(null);
    relations.set([]);
    relationCitations.set({});
    relationsError.set(null);
    relationTargetId.set(null);
    relationType.set("related");
    relationRationale.set("");
    relationEvidence.set("");
    if (explicit) {
      void runReadingCommand({ itemId, action: "open" });
    } else {
      void reloadSnapshot();
    }
  };

  const requestInspectorTab = (tab: InspectorTab): void => {
    inspectorRequest.set({ tab, serial: ++inspectorRequestSerial });
  };

  const openItem = (itemId: string): void => {
    view.set("library");
    libraryDisplay.set("reader");
    requestInspectorTab("summary");
    selectItem(itemId, true);
  };

  const showView = (next: ShellView): void => {
    view.set(next);
    if (next === "library") libraryDisplay.set("cards");
    if (next === "today") {
      void loadToday();
      if (!insightsVisited) void loadInsights();
    }
    if (next === "inbox") void loadInbox();
    if (next === "notes") void loadNotesOverview();
    if (next === "timeline") void loadTimeline();
    if (next === "insights") void loadInsights();
    if (next === "agent") void loadAgent();
  };

  const enableAgent = (): void => {
    if (agentBusy()) return;
    agentBusy.set(true);
    agentError.set(null);
    void acknowledgeAgentProvider(true)
      .then((settings) => agentSettings.set(settings))
      .catch((error) => agentError.set(errorMessage(error)))
      .finally(() => agentBusy.set(false));
  };

  const changeDefaultAgent = (kind: TaskKind, agentId: string): void => {
    if (agentBusy()) return;
    agentBusy.set(true);
    agentError.set(null);
    void setDefaultAgent({ kind, agentId })
      .then((settings) => agentSettings.set(settings))
      .catch((error) => agentError.set(errorMessage(error)))
      .finally(() => agentBusy.set(false));
  };

  const runAgent = async (kind: "summarize" | "chat", regenerate: boolean): Promise<void> => {
    const current = snapshot();
    const contentId = selectedItemId();
    const settings = agentSettings();
    if (!current || !contentId || agentBusy() || activeAgentTask()) return;
    if (!settings?.acknowledged) {
      agentError.set("Confirm where Agent content is sent before the first run");
      return;
    }
    const question = kind === "chat" ? agentQuestion().trim() : "";
    if (kind === "chat" && question === "") return;
    if ([...question].length > 2000) {
      agentError.set("The question is too long");
      return;
    }
    const agentId = kind === "summarize" ? settings.defaultSummarize : settings.defaultChat;
    const provider = "magpie";
    const modelId = process.env.MAX_AGENT_MODEL ?? "openrouter/meta/muse-ember-1.1:free";
    const selection = kind === "chat" ? activeCitation() : null;
    const key = sha256Hex(new TextEncoder().encode(JSON.stringify([
      kind, agentId, provider, modelId, agentLanguage(), contentId, current.versionId,
      question, selection?.blockId ?? "", selection?.startRune ?? "", selection?.endRune ?? "",
    ])));
    const context = {
      title: current.item.title,
      source: current.item.canonicalUrl,
      contentType: current.item.contentType,
      blocks: current.blocks.map((block) => ({ id: block.id, versionId: current.versionId, text: block.text, startRune: block.startRune, page: block.page ?? null })),
      selection: selection ? { blockId: selection.blockId, quote: selection.quote } : null,
      notes: (notes()?.notes ?? []).map((note) => ({ title: note.title, markdown: note.markdown })),
      history: kind === "chat" ? agentChat().slice(-12).map((message) => ({ role: message.role, text: message.content })) : [],
      question,
      partial: current.hasMoreBlocks,
      coverage: current.hasMoreBlocks
        ? `The prompt includes ${current.blocks.length} of ${current.totalBlocks} blocks, about ${Math.floor(current.blocks.length * 100 / current.totalBlocks)}% of the item.`
        : "",
    };
    agentBusy.set(true);
    agentError.set(null);
    agentStreamText.set("");
    startAgentPolling();
    try {
      const outcome = await runTask({
        kind,
        agentId,
        provider,
        modelId,
        language: agentLanguage(),
        idempotencyKey: `${kind}:${key}`,
        contentId,
        context,
        regenerate,
        homeDir: process.env.MAX_AGENT_HOME_DIR ?? homedir(),
        agentDir: process.env.MAX_AGENT_DIR ?? `${process.env.MAX_AGENT_HOME_DIR ?? homedir()}/.pi/agent`,
        onStreamedReply: (_taskId, reply) => {
          if (selectedItemId() === contentId) agentStreamText.set(reply);
        },
      });
      if (selectedItemId() !== contentId) return;
      if (outcome.task.state === "failed") {
        agentError.set(outcome.task.errorMessage || "The Agent task failed");
      } else if (outcome.task.state === "cancelled") {
        agentStreamText.set("");
      } else if (outcome.task.state === "succeeded") {
        agentStreamText.set("");
        if (kind === "chat") agentQuestion.set("");
      }
    } catch (error) {
      if (selectedItemId() === contentId) agentError.set(errorMessage(error));
    } finally {
      stopAgentPolling();
      agentBusy.set(false);
      await loadAgent();
    }
  };

  const cancelAgent = async (taskId: string): Promise<void> => {
    if (!taskId) return;
    try {
      await cancelAgentTask(taskId);
      agentStreamText.set("");
    } catch (error) {
      agentError.set(errorMessage(error));
    } finally {
      await loadAgent();
    }
  };

  const saveAgentSummary = async (): Promise<void> => {
    const summary = agentSummary();
    const contentId = selectedItemId();
    if (!summary || !contentId || agentBusy()) return;
    agentBusy.set(true);
    agentError.set(null);
    try {
      await saveSummaryToNote(summary.resourceId, true);
      if (selectedItemId() === contentId) {
        status.set("Summary saved to Notes");
        await loadNotes();
      }
    } catch (error) {
      if (selectedItemId() === contentId) agentError.set(errorMessage(error));
    } finally {
      agentBusy.set(false);
    }
  };

  const saveAgentChat = async (messageId: string): Promise<void> => {
    const contentId = selectedItemId();
    if (!contentId || agentBusy()) return;
    agentBusy.set(true);
    agentError.set(null);
    try {
      await saveChatToNote(messageId, true);
      if (selectedItemId() === contentId) {
        status.set("Chat answer saved to Notes");
        await loadNotes();
      }
    } catch (error) {
      if (selectedItemId() === contentId) agentError.set(errorMessage(error));
    } finally {
      agentBusy.set(false);
    }
  };

  const runTodayMutation = async (
    operation: () => Promise<TodaySnapshot>,
    failure: string,
  ): Promise<void> => {
    if (todayBusy()) return;
    todayBusy.set(true);
    try {
      today.set(await operation());
    } catch (error) {
      todayError.set(`${failure}: ${errorMessage(error)}`);
    } finally {
      todayBusy.set(false);
    }
  };

  const reloadItems = async (preferItemId?: string): Promise<void> => {
    const request = ++libraryRequest;
    libraryBusy.set(true);
    libraryOffset.set(0);
    libraryHasMore.set(false);
    let list: ItemSummary[];
    try {
      list = await listItems({ ...libraryFilters(), offset: 0 });
    } finally {
      if (request === libraryRequest) libraryBusy.set(false);
    }
    if (request !== libraryRequest) return;
    items.set(list);
    void loadRelationCounts(list).catch(() => undefined);
    if (list.length === 0) libraryDisplay.set("cards");
    libraryOffset.set(list.length);
    libraryHasMore.set(list.length === LIBRARY_PAGE_SIZE);
    const target = preferItemId ?? selectedItemId() ?? list[0]?.id;
    if (target && target !== selectedItemId()) {
      selectItem(target);
    } else if (target) {
      await reloadSnapshot();
    }
  };

  const loadMoreItems = async (): Promise<void> => {
    if (libraryBusy() || !libraryHasMore()) return;
    const request = ++libraryRequest;
    const offset = libraryOffset();
    libraryBusy.set(true);
    try {
      const list = await listItems({ ...libraryFilters(), offset });
      if (request !== libraryRequest) return;
      items.set([...items(), ...list]);
      void loadRelationCounts([...items(), ...list]).catch(() => undefined);
      libraryOffset.set(offset + list.length);
      libraryHasMore.set(list.length === LIBRARY_PAGE_SIZE);
    } catch (error) {
      if (request === libraryRequest) {
        savedViewsError.set(`Could not load more items: ${errorMessage(error)}`);
      }
    } finally {
      if (request === libraryRequest) libraryBusy.set(false);
    }
  };

  const reloadSavedViews = async (): Promise<void> => {
    try {
      savedViews.set(await listSavedViews());
      savedViewsError.set(null);
    } catch (error) {
      savedViewsError.set(`Could not load saved views: ${errorMessage(error)}`);
    }
  };

  const updateLibraryFilters = (next: ListItemsInput): void => {
    libraryFilters.set({ ...next, savedViewId: undefined });
    void reloadItems().catch((error) => {
      savedViewsError.set(`Could not filter Library: ${errorMessage(error)}`);
    });
  };

  const runSavedViewMutation = async (
    operation: () => Promise<unknown>,
    clearName = false,
  ): Promise<void> => {
    if (savedViewsBusy()) return;
    savedViewsBusy.set(true);
    savedViewsError.set(null);
    try {
      await operation();
      if (clearName) savedViewName.set("");
      await reloadSavedViews();
    } catch (error) {
      savedViewsError.set(`Could not update saved views: ${errorMessage(error)}`);
    } finally {
      savedViewsBusy.set(false);
    }
  };

  const saveCurrentView = (): void => {
    const name = savedViewName().trim();
    if (!name) return;
    const current = libraryFilters();
    void runSavedViewMutation(() => saveSavedView({
      name,
      contentType: current.contentType ?? "",
      readingState: current.readingState ?? "",
      tagId: current.tagId ?? "",
      sort: current.sort ?? "newest",
    }), true);
  };

  const applySavedView = (saved: SavedView): void => {
    const next: ListItemsInput = {
      savedViewId: saved.id,
      contentType: saved.contentType,
      readingState: saved.readingState,
      tagId: saved.tagId,
      sort: saved.sort,
    };
    libraryFilters.set(next);
    void reloadItems().catch((error) => {
      savedViewsError.set(`Could not apply saved view: ${errorMessage(error)}`);
    });
  };

  const pinSavedView = (saved: SavedView): void => {
    void runSavedViewMutation(() => setSavedViewPinned({
      id: saved.id,
      pinned: saved.pinnedAtMs === null,
    }));
  };

  const deleteSavedViewById = (saved: SavedView): void => {
    void runSavedViewMutation(async () => {
      await deleteSavedView({ id: saved.id });
      if (libraryFilters().savedViewId === saved.id) {
        libraryFilters.set({ sort: "newest" });
        await reloadItems();
      }
    });
  };

  const boot = async (): Promise<void> => {
    if (booting) return;
    const dataDir = resolveDataDir();
    if (!dataDir) {
      bootError.set(MISSING_DATA_DIR);
      return;
    }
    booting = true;
    bootError.set(null);
    try {
      await openReaderCore(dataDir);
      await reconcileAgentTasks();
      await Promise.all([reloadItems(), reloadSavedViews(), loadAgent()]);
    } catch (error) {
      bootError.set(`Could not open your library: ${errorMessage(error)}`);
    } finally {
      booting = false;
    }
  };
  void boot();

  keymap.bind(
    "mod+a",
    () => {
      surfaceView?.selectAll();
    },
    { when: "notEditing" },
  );

  const toggleShortlist = (): void => {
    const current = snapshot();
    if (!current) return;
    void runReadingCommand({
      itemId: current.item.id,
      action: "shortlist",
      shortlisted: current.item.shortlistedAtMs === null,
    });
  };

  const toggleArchive = (): void => {
    const current = snapshot();
    if (!current) return;
    void runReadingCommand({
      itemId: current.item.id,
      action: "archive",
      archived: current.item.archivedAtMs === null,
    });
  };

  keymap.bind(
    {
      "mod+n": () => openCapture(),
      "mod+shift+s": toggleShortlist,
      "mod+shift+a": toggleArchive,
      "mod+shift+g": () => showView("agent"),
    },
    { when: "notEditing" },
  );

  const focusSearch = (): void => {
    showView("library");
    setTimeout(() => searchInput?.focus(), 0);
  };

  const focusNewTag = (): void => {
    if (!selectedItemId()) return;
    showView("library");
    requestInspectorTab("tags");
    if (!isWide()) detailOpen.set(true);
    let attempts = 0;
    const focus = (): void => {
      attempts += 1;
      if (newTagInput) {
        newTagInput.node.reveal({ vertical: "nearest" });
        newTagInput.focus();
        return;
      }
      if (attempts < 20) setTimeout(focus, 50);
    };
    setTimeout(focus, 0);
  };

  keymap.bind("mod+f", focusSearch);
  keymap.bind("mod+shift+t", focusNewTag, { when: "notEditing" });

  effect(() => {
    const hasSnapshot = snapshot() !== null;
    const hasSelection = selectedItemId() !== null;
    Menu.setApplicationMenu([
      {
        label: "Max Reader",
        submenu: [
          { role: "about" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "showAll" },
          { role: "quit" },
        ],
      },
      {
        label: "File",
        submenu: [
          { label: "Capture…", shortcut: "mod+n", when: "notEditing", onSelect: () => openCapture() },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
          { type: "separator" },
          { label: "Search", shortcut: "mod+f", onSelect: focusSearch },
        ],
      },
      {
        label: "Item",
        submenu: [
          {
            label: "Toggle Shortlist",
            shortcut: "mod+shift+s",
            when: "notEditing",
            disabled: !hasSnapshot,
            onSelect: toggleShortlist,
          },
          {
            label: "Toggle Archive",
            shortcut: "mod+shift+a",
            when: "notEditing",
            disabled: !hasSnapshot,
            onSelect: toggleArchive,
          },
          { type: "separator" },
          {
            label: "New Tag…",
            shortcut: "mod+shift+t",
            disabled: !hasSelection,
            onSelect: focusNewTag,
          },
        ],
      },
      {
        label: "View",
        submenu: [
          { label: "Today", checked: view() === "today", onSelect: () => showView("today") },
          { label: "Inbox", checked: view() === "inbox", onSelect: () => showView("inbox") },
          { label: "Timeline", checked: view() === "timeline", onSelect: () => showView("timeline") },
          { label: "Library", checked: destination() === "library", onSelect: () => showView("library") },
          { label: "Notes", checked: view() === "notes", onSelect: () => showView("notes") },
          {
            label: "Tags",
            checked: destination() === "tags",
            disabled: !hasSelection,
            onSelect: () => {
              showView("library");
              requestInspectorTab("tags");
            },
          },
          { label: "Review", checked: view() === "insights", onSelect: () => showView("insights") },
          { type: "separator" },
          {
            label: "Agent",
            shortcut: "mod+shift+g",
            when: "notEditing",
            checked: view() === "agent",
            onSelect: () => showView("agent"),
          },
        ],
      },
      {
        label: "Window",
        submenu: [
          { role: "minimize" },
          { role: "zoom" },
          { role: "close" },
        ],
      },
    ]);
  });

  const handleSelection = (
    text: string,
    start: number | null | undefined,
  ): void => {
    const current = snapshot();
    if (!text || !current) {
      return;
    }
    pendingSelection.set(segmentsForSelection(current.blocks, text, start));
  };

  const claimLabel = (
    current: ReaderSnapshot,
    segment: PendingSegment,
  ): string => {
    const block = current.blocks.find((candidate) => candidate.id === segment.blockId);
    const paragraph = block ? block.ordinal + 1 : "?";
    return `User-saved citation (paragraph ${paragraph}, runes ${segment.startRune}-${segment.endRune})`;
  };

  const savePendingSelection = async (
    mode: "selection" | "agent",
  ): Promise<void> => {
    const pending = pendingSelection();
    const current = snapshot();
    if (!pending || !current || savingSelection()) return;
    const claims = pending.map((segment) => claimLabel(current, segment));
    savingSelection.set(true);
    try {
      for (let i = 0; i < pending.length; i++) {
        const segment = pending[i];
        const input = {
          itemId: current.item.id,
          versionId: current.versionId,
          blockId: segment.blockId,
          startRune: segment.startRune,
          endRune: segment.endRune,
        };
        if (mode === "agent") {
          await saveAgentCitation({ ...input, claimText: claims[i] });
        } else {
          await saveSelection(input);
        }
      }
      surfaceView?.clearSelection();
      pendingSelection.set(null);
      await reloadSnapshot();
      if (mode === "agent") {
        status.set(
          pending.length > 1
            ? `Agent citations saved (${pending.length} paragraphs)`
            : `Agent citation saved: ${claims[0]}`,
        );
      } else {
        status.set(
          pending.length > 1
            ? `Selection saved in ${pending.length} paragraphs`
            : "Selection saved",
        );
      }
    } catch (error) {
      status.set(
        mode === "agent"
          ? `Could not save Agent citation: ${errorMessage(error)}`
          : `Could not save selection: ${errorMessage(error)}`,
      );
      await reloadSnapshot().catch(() => undefined);
    } finally {
      savingSelection.set(false);
    }
  };

  const clearPendingSelection = (): void => {
    surfaceView?.clearSelection();
    pendingSelection.set(null);
  };

  const activateCitation = (anchor: CitationAnchor): void => {
    activeCitation.set(anchor);
    view.set("library");
    libraryDisplay.set("reader");
    status.set(`Showing citation: ${anchor.quote}`);
    const blockView = blockViews.get(anchor.blockId);
    if (blockView) {
      setTimeout(() => {
        blockView.reveal({ vertical: "center" });
      }, 0);
    }
  };

  const activePassage = (): CitationAnchor | null => {
    const active = activeCitation();
    const current = snapshot();
    if (!active || !current) return null;
    return (
      current.passages.find(
        (anchor) =>
          anchor.blockId === active.blockId &&
          anchor.versionId === active.versionId &&
          anchor.startRune === active.startRune &&
          anchor.endRune === active.endRune,
      ) ?? null
    );
  };

  const linkInput = (noteId: string, anchor: CitationAnchor) => {
    const current = snapshot();
    if (!current) throw new Error("Open an item before linking a note");
    return {
      noteId,
      itemId: current.item.id,
      versionId: anchor.versionId,
      blockId: anchor.blockId,
      startRune: anchor.startRune,
      endRune: anchor.endRune,
    };
  };

  const openNewNote = (linkSelection: boolean): void => {
    noteEditing.set(null);
    noteTitle.set("");
    noteMarkdown.set("");
    noteError.set(null);
    noteLinkOnSave.set(linkSelection && activePassage() !== null);
    noteEditorOpen.set(true);
  };

  const openEditNote = (note: Note): void => {
    noteEditing.set(note);
    noteTitle.set(note.title);
    noteMarkdown.set(note.markdown);
    noteError.set(null);
    noteLinkOnSave.set(false);
    noteEditorOpen.set(true);
  };

  const saveNoteEditor = async (): Promise<void> => {
    const current = snapshot();
    if (!current || noteBusy()) return;
    if (!noteTitle().trim() && !noteMarkdown().trim()) {
      noteError.set("Enter a title or Markdown before saving.");
      return;
    }
    noteBusy.set(true);
    noteError.set(null);
    try {
      const editing = noteEditing();
      const saved = await saveNote({
        noteId: editing?.id ?? null,
        contentId: current.item.id,
        title: noteTitle(),
        markdown: noteMarkdown(),
        expectedRevision: editing?.revision ?? null,
      });
      if (noteLinkOnSave()) {
        const passage = activePassage();
        if (!passage) throw new Error("The selected passage is no longer available");
        notes.set(await linkNoteToPassage(linkInput(saved.id, passage)));
      } else {
        await loadNotes();
      }
      noteEditorOpen.set(false);
      noteEditing.set(null);
      noteLinkOnSave.set(false);
      status.set(editing ? "Note updated" : "Note saved");
    } catch (error) {
      noteError.set(errorMessage(error));
    } finally {
      noteBusy.set(false);
    }
  };

  const linkNote = async (note: Note): Promise<void> => {
    const passage = activePassage();
    if (!passage || noteBusy()) return;
    noteBusy.set(true);
    noteError.set(null);
    try {
      notes.set(await linkNoteToPassage(linkInput(note.id, passage)));
      status.set("Passage linked to note");
    } catch (error) {
      noteError.set(errorMessage(error));
    } finally {
      noteBusy.set(false);
    }
  };

  const isCurrentItem = (itemId: string | null): boolean =>
    itemId !== null && selectedItemId() === itemId;

  const addTag = async (): Promise<void> => {
    const contentId = selectedItemId();
    if (!contentId || tagsBusy()) return;
    const name = tagName().trim();
    if (!name) {
      tagsError.set("Enter a tag name to add.");
      return;
    }
    tagsBusy.set(true);
    tagsError.set(null);
    try {
      const outcome = await createTag({ name });
      await assignTag({ tagId: outcome.tag.id, resourceId: contentId });
      if (isCurrentItem(contentId)) {
        tagName.set("");
        status.set(`Tag added: ${outcome.tag.name}`);
        await loadTags();
        await reloadItems();
      }
    } catch (error) {
      if (isCurrentItem(contentId)) tagsError.set(errorMessage(error));
    } finally {
      if (isCurrentItem(contentId)) tagsBusy.set(false);
    }
  };

  const startRenameTag = (tag: Tag): void => {
    renameTagId.set(tag.id);
    renameTagValue.set(tag.name);
    mergeSourceTagId.set(null);
    deleteTagId.set(null);
    tagsError.set(null);
  };

  const saveRenameTag = async (): Promise<void> => {
    const tagId = renameTagId();
    const itemId = selectedItemId();
    if (!tagId || tagsBusy()) return;
    const name = renameTagValue().trim();
    if (!name) {
      tagsError.set("Enter a tag name.");
      return;
    }
    tagsBusy.set(true);
    tagsError.set(null);
    try {
      const renamed = await renameTag({ tagId, name });
      if (isCurrentItem(itemId)) {
        renameTagId.set(null);
        status.set(`Tag renamed: ${renamed.name}`);
        await loadTags();
      }
    } catch (error) {
      if (isCurrentItem(itemId)) tagsError.set(errorMessage(error));
    } finally {
      if (isCurrentItem(itemId)) tagsBusy.set(false);
    }
  };

  const removeTagAssignment = async (
    assignment: TagAssignment,
  ): Promise<void> => {
    const itemId = selectedItemId();
    if (tagsBusy()) return;
    tagsBusy.set(true);
    tagsError.set(null);
    try {
      await unassignTag({ assignmentId: assignment.id });
      if (isCurrentItem(itemId)) {
        if (renameTagId() === assignment.tagId) renameTagId.set(null);
        if (mergeSourceTagId() === assignment.tagId) mergeSourceTagId.set(null);
        if (deleteTagId() === assignment.tagId) deleteTagId.set(null);
        status.set("Tag removed from this item");
        await loadTags();
        await reloadItems();
      }
    } catch (error) {
      if (isCurrentItem(itemId)) tagsError.set(errorMessage(error));
    } finally {
      if (isCurrentItem(itemId)) tagsBusy.set(false);
    }
  };

  const startMergeTag = (tag: Tag): void => {
    mergeSourceTagId.set(tag.id);
    renameTagId.set(null);
    deleteTagId.set(null);
    tagsError.set(null);
  };

  const mergeTagInto = async (target: Tag): Promise<void> => {
    const sourceTagId = mergeSourceTagId();
    const itemId = selectedItemId();
    if (!sourceTagId || tagsBusy()) return;
    tagsBusy.set(true);
    tagsError.set(null);
    try {
      const outcome = await mergeTags({
        sourceTagId,
        targetTagId: target.id,
      });
      if (isCurrentItem(itemId)) {
        mergeSourceTagId.set(null);
        if (renameTagId() === sourceTagId) renameTagId.set(null);
        if (deleteTagId() === sourceTagId) deleteTagId.set(null);
        status.set(
          `Merged ${outcome.merge.sourceName} into ${outcome.merge.targetName}`,
        );
        await loadTags();
        await reloadItems();
      }
    } catch (error) {
      if (isCurrentItem(itemId)) tagsError.set(errorMessage(error));
    } finally {
      if (isCurrentItem(itemId)) tagsBusy.set(false);
    }
  };

  const confirmDeleteTag = async (): Promise<void> => {
    const tagId = deleteTagId();
    const itemId = selectedItemId();
    if (!tagId || tagsBusy()) return;
    tagsBusy.set(true);
    tagsError.set(null);
    try {
      await deleteTag({ tagId, confirmed: true });
      if (isCurrentItem(itemId)) {
        deleteTagId.set(null);
        if (renameTagId() === tagId) renameTagId.set(null);
        if (mergeSourceTagId() === tagId) mergeSourceTagId.set(null);
        status.set("Tag deleted");
        await loadTags();
        await reloadItems();
      }
    } catch (error) {
      if (isCurrentItem(itemId)) tagsError.set(errorMessage(error));
    } finally {
      if (isCurrentItem(itemId)) tagsBusy.set(false);
    }
  };

  const confirmTagDeleteProposalAction = async (
    proposal: TagDeleteProposal,
  ): Promise<void> => {
    const itemId = selectedItemId();
    if (tagsBusy()) return;
    tagsBusy.set(true);
    tagsError.set(null);
    try {
      const deleted = await confirmTagDeleteProposal({ proposalId: proposal.id });
      if (isCurrentItem(itemId)) {
        if (deleteTagId() === proposal.tagId) deleteTagId.set(null);
        if (renameTagId() === proposal.tagId) renameTagId.set(null);
        if (mergeSourceTagId() === proposal.tagId) mergeSourceTagId.set(null);
        status.set(`Tag deleted: ${deleted.name}`);
        await loadTags();
        await reloadItems();
      }
    } catch (error) {
      if (isCurrentItem(itemId)) tagsError.set(errorMessage(error));
    } finally {
      if (isCurrentItem(itemId)) tagsBusy.set(false);
    }
  };

  const submitRelation = async (): Promise<void> => {
    const contentId = selectedItemId();
    const current = snapshot();
    if (!contentId || !current || relationsBusy()) return;
    if (current.item.id !== contentId) return;
    const itemId = contentId;
    const targetId = relationTargetId();
    if (!targetId) {
      relationsError.set("Choose a target item for the relation.");
      return;
    }
    if (!relationRationale().trim()) {
      relationsError.set("Enter a rationale for the relation.");
      return;
    }
    if (!relationEvidence().trim()) {
      relationsError.set("Enter evidence for the relation.");
      return;
    }
    relationsBusy.set(true);
    relationsError.set(null);
    try {
      const outcome = await suggestRelation({
        fromResourceId: contentId,
        toResourceId: targetId,
        relationType: relationType(),
        fromVersionId: current.versionId,
        rationale: relationRationale().trim(),
        evidence: relationEvidence().trim(),
      });
      if (isCurrentItem(itemId)) {
        relationRationale.set("");
        relationEvidence.set("");
        status.set(
          outcome.created ? "Relation suggested" : "Relation already suggested",
        );
        await loadRelations();
      }
    } catch (error) {
      if (isCurrentItem(itemId)) relationsError.set(errorMessage(error));
    } finally {
      if (isCurrentItem(itemId)) relationsBusy.set(false);
    }
  };

  const findConnections = async (): Promise<void> => {
    const contentId = selectedItemId();
    const current = snapshot();
    if (!contentId || !current || relationsBusy() || relationsFinding()) return;
    if (current.item.id !== contentId) return;
    const settings = agentSettings();
    if (!settings?.acknowledged) {
      relationsError.set("Confirm where Agent content is sent before the first run");
      return;
    }
    relationsFinding.set(true);
    relationsError.set(null);
    try {
      const candidates = [];
      for (const item of items()) {
        if (candidates.length >= FIND_CONNECTIONS_MAX_CANDIDATES) break;
        if (item.id === contentId) continue;
        let other: ReaderSnapshot | null = null;
        try {
          other = normalizeSnapshot(await readerSnapshot(item.id));
        } catch {
          continue;
        }
        if (!other || other.blocks.length === 0) continue;
        candidates.push({
          contentId: item.id,
          versionId: other.versionId,
          title: other.item.title,
          source: other.item.canonicalUrl,
          blocks: other.blocks
            .slice(0, FIND_CONNECTIONS_MAX_BLOCKS)
            .map((block) => ({
              id: block.id,
              versionId: other.versionId,
              text: block.text,
              startRune: block.startRune,
              page: block.page ?? null,
            })),
        });
      }
      if (selectedItemId() !== contentId) return;
      if (candidates.length === 0) {
        relationsError.set("No other saved item to connect to yet.");
        return;
      }
      const tagTargetIds = [
        contentId,
        ...candidates.map((candidate) => candidate.contentId),
      ];
      const tagTargetTitles = [
        current.item.title,
        ...candidates.map((candidate) => candidate.title),
      ];
      const allTagsNow = await listTags();
      const nameById = new Map(
        allTagsNow
          .filter((tag) => isTagActive(tag))
          .map((tag) => [tag.id, tag.name]),
      );
      const assignmentsByTarget = await Promise.all(
        tagTargetIds.map((resourceId) => listTagAssignments({ resourceId })),
      );
      const tagTargets = tagTargetIds.map((resourceId, index) => {
        const names: string[] = [];
        for (const assignment of assignmentsByTarget[index]) {
          const name = nameById.get(assignment.tagId);
          if (name !== undefined && !names.includes(name)) names.push(name);
        }
        return {
          resourceId,
          title: tagTargetTitles[index],
          tags: names.slice(0, 12),
        };
      });
      if (selectedItemId() !== contentId) return;
      const provider = "magpie";
      const modelId = process.env.MAX_AGENT_MODEL ?? "openrouter/meta/muse-ember-1.1:free";
      const key = sha256Hex(
        new TextEncoder().encode(
          JSON.stringify([
            "discover_relations",
            settings.defaultRelations,
            provider,
            modelId,
            agentLanguage(),
            contentId,
            current.versionId,
            candidates.map((candidate) => [
              candidate.contentId,
              candidate.versionId,
              candidate.blocks.map((block) => block.id),
            ]),
            tagTargets.map((target) => [
              target.resourceId,
              target.title,
              target.tags,
            ]),
          ]),
        ),
      );
      const outcome = await runTask({
        kind: "discover_relations",
        agentId: settings.defaultRelations,
        provider,
        modelId,
        language: agentLanguage(),
        idempotencyKey: `discover_relations:${key}`,
        contentId,
        context: {
          title: current.item.title,
          source: current.item.canonicalUrl,
          contentType: current.item.contentType,
          blocks: current.blocks
            .slice(0, FIND_CONNECTIONS_MAX_BLOCKS)
            .map((block) => ({
              id: block.id,
              versionId: current.versionId,
              text: block.text,
              startRune: block.startRune,
              page: block.page ?? null,
            })),
          candidates,
          tagTargets,
        },
        homeDir: process.env.MAX_AGENT_HOME_DIR ?? homedir(),
        agentDir:
          process.env.MAX_AGENT_DIR ??
          `${process.env.MAX_AGENT_HOME_DIR ?? homedir()}/.pi/agent`,
      });
      if (selectedItemId() !== contentId) return;
      if (outcome.task.state === "failed") {
        relationsError.set(outcome.task.errorMessage || "Could not find connections");
      } else if (outcome.task.state === "cancelled") {
        relationsError.set("Finding connections was cancelled");
      } else if (outcome.task.state === "succeeded") {
        await loadRelations();
        await loadTags();
        if (todayVisited) void loadToday();
        status.set(
          outcome.ran
            ? "Connections updated"
            : "Connections already up to date",
        );
      }
      if (selectedItemId() === contentId) await loadAgent();
    } catch (error) {
      if (selectedItemId() === contentId) relationsError.set(errorMessage(error));
    } finally {
      if (selectedItemId() === contentId) relationsFinding.set(false);
    }
  };

  const pinRelationById = async (relation: Relation): Promise<void> => {
    const itemId = selectedItemId();
    if (relationsBusy()) return;
    relationsBusy.set(true);
    relationsError.set(null);
    try {
      await pinRelation({ relationId: relation.id });
      if (isCurrentItem(itemId)) {
        status.set("Relation pinned");
        await loadRelations();
      }
    } catch (error) {
      if (isCurrentItem(itemId)) relationsError.set(errorMessage(error));
    } finally {
      if (isCurrentItem(itemId)) relationsBusy.set(false);
    }
  };

  const dismissRelationById = async (relation: Relation): Promise<void> => {
    const itemId = selectedItemId();
    if (relationsBusy()) return;
    relationsBusy.set(true);
    relationsError.set(null);
    try {
      await dismissRelation({ relationId: relation.id });
      if (isCurrentItem(itemId)) {
        status.set("Relation dismissed");
        await loadRelations();
      }
    } catch (error) {
      if (isCurrentItem(itemId)) relationsError.set(errorMessage(error));
    } finally {
      if (isCurrentItem(itemId)) relationsBusy.set(false);
    }
  };

  const submitCapture = async (): Promise<void> => {
    if (captureBusy()) return;
    const url = captureValue().trim();
    if (!url) {
      captureError.set("Enter a URL to capture.");
      return;
    }
    captureBusy.set(true);
    captureError.set(null);
    try {
      const outcome = await captureUrl(url);
      captureOpen.set(false);
      captureValue.set("");
      await reloadItems(outcome.item.id);
      status.set(
        outcome.failed
          ? `Capture failed: ${outcome.item.title}`
          : outcome.duplicate
            ? "Already in your library"
            : `Captured: ${outcome.item.title}`,
      );
    } catch (error) {
      captureError.set(errorMessage(error));
    } finally {
      captureBusy.set(false);
    }
  };

  const openCapture = (): void => {
    captureError.set(null);
    captureOpen.set(true);
  };

  const retryCapture = async (): Promise<void> => {
    const itemId = selectedItemId();
    if (!itemId || retryBusy()) return;
    retryBusy.set(true);
    try {
      const outcome = await retryVersion(itemId);
      await reloadItems(outcome.item.id);
      status.set(
        outcome.failed
          ? `Capture failed: ${outcome.item.title}`
          : `Captured: ${outcome.item.title}`,
      );
    } catch (error) {
      status.set(`Could not retry capture: ${errorMessage(error)}`);
    } finally {
      retryBusy.set(false);
    }
  };

  const refreshItem = async (): Promise<void> => {
    const itemId = selectedItemId();
    if (!itemId || retryBusy()) return;
    retryBusy.set(true);
    try {
      const outcome = await retryVersion(itemId);
      await reloadItems(outcome.item.id);
      status.set(
        outcome.failed
          ? `Refresh failed: ${outcome.failureCode ?? "capture failed"}`
          : `Refreshed: ${outcome.item.title}`,
      );
    } catch (error) {
      status.set(`Could not refresh: ${errorMessage(error)}`);
    } finally {
      retryBusy.set(false);
    }
  };

  const pickPdf = async (): Promise<void> => {
    if (captureBusy()) return;
    captureBusy.set(true);
    try {
      const picked = await Picker.pickFiles({
        multiple: false,
        limit: 1,
        filters: [{ name: "PDF files", extensions: ["pdf"] }],
      });
      const first = picked[0];
      if (!first) {
        status.set("No PDF selected");
        return;
      }
      if (first.status !== "read" || first.file === null) {
        status.set(`Could not add ${first.name}: file is too large`);
        return;
      }
      const bytes = new Uint8Array(await first.file.arrayBuffer());
      const outcome = await capturePdf(bytes, first.name);
      await reloadItems(outcome.item.id);
      status.set(
        outcome.failed
          ? `Capture failed: ${outcome.item.title}`
          : outcome.duplicate
            ? "Already in your library"
            : `Captured: ${outcome.item.title}`,
      );
    } catch (error) {
      status.set(`Could not add PDF: ${errorMessage(error)}`);
    } finally {
      captureBusy.set(false);
    }
  };

  const undoTagMergeById = async (merge: TagMerge): Promise<void> => {
    if (tagsBusy()) return;
    tagsBusy.set(true);
    tagsError.set(null);
    try {
      await undoStoredTagMerge({ mergeId: merge.id });
      status.set(`Undid merge of ${merge.sourceName} into ${merge.targetName}`);
      await loadTags();
      await reloadItems();
    } catch (error) {
      tagsError.set(errorMessage(error));
    } finally {
      tagsBusy.set(false);
    }
  };

  const tagsPanel: TagsPanelProps = {
    tags: allTags,
    assignments: tagAssignments,
    merges: tagMerges,
    audit: tagAudit,
    onUndoMerge: (merge) => void undoTagMergeById(merge),
    loading: tagsLoading,
    error: tagsError,
    busy: tagsBusy,
    newTagName: tagName,
    onNewTagName: (value) => tagName.set(value),
    newTagInputRef: (node) => {
      newTagInput = node;
    },
    onAddTag: () => void addTag(),
    onRemoveAssignment: (assignment) => void removeTagAssignment(assignment),
    renameTagId,
    renameValue: renameTagValue,
    onRenameValue: (value) => renameTagValue.set(value),
    onStartRename: startRenameTag,
    onSaveRename: () => void saveRenameTag(),
    onCancelRename: () => {
      renameTagId.set(null);
      tagsError.set(null);
    },
    mergeSourceTagId,
    onStartMerge: startMergeTag,
    onMergeInto: (target) => void mergeTagInto(target),
    onCancelMerge: () => {
      mergeSourceTagId.set(null);
      tagsError.set(null);
    },
    deleteTagId,
    onStartDelete: (tag) => {
      deleteTagId.set(tag.id);
      tagsError.set(null);
    },
    onConfirmDelete: () => void confirmDeleteTag(),
    onCancelDelete: () => {
      deleteTagId.set(null);
      tagsError.set(null);
    },
    deleteProposals: tagDeleteProposals,
    onConfirmTagDeleteProposal: (proposal) =>
      void confirmTagDeleteProposalAction(proposal),
  };

  const relationsPanel: RelationsPanelProps = {
    relations,
    citations: relationCitations,
    items: () => items(),
    currentItemId: selectedItemId,
    loading: relationsLoading,
    error: relationsError,
    busy: relationsBusy,
    targetId: relationTargetId,
    onSelectTarget: (itemId) => relationTargetId.set(itemId),
    relationType,
    onSelectType: (type) => relationType.set(type),
    rationale: relationRationale,
    onRationale: (value) => relationRationale.set(value),
    evidence: relationEvidence,
    onEvidence: (value) => relationEvidence.set(value),
    onSuggest: () => void submitRelation(),
    onFindConnections: () => void findConnections(),
    discovering: relationsFinding,
    onPin: (relation) => void pinRelationById(relation),
    onDismiss: (relation) => void dismissRelationById(relation),
    onActivate: activateCitation,
    active: activeCitation,
  };

  const agentPanelProps = {
    itemId: selectedItemId,
    readable: () => (snapshot()?.blocks.length ?? 0) > 0,
    settings: agentSettings,
    summary: agentSummary,
    chat: agentChat,
    tasks: agentTasks,
    active: activeAgentTask,
    streamText: agentStreamText,
    language: agentLanguage,
    question: agentQuestion,
    selection: activeCitation,
    busy: agentBusy,
    error: agentError,
    onLanguage: (value: string) => {
      if (value === "zh-Hans" || value === "en") agentLanguage.set(value);
    },
    onQuestion: (value: string) => agentQuestion.set(value),
    onEnable: enableAgent,
    onDefaultAgent: changeDefaultAgent,
    onSummary: (regenerate: boolean) => void runAgent("summarize", regenerate),
    onChat: () => void runAgent("chat", false),
    onCancel: (taskId: string) => void cancelAgent(taskId),
    onClearSelection: () => activeCitation.set(null),
    onCitation: activateCitation,
    onSaveSummary: () => void saveAgentSummary(),
    onSaveChat: (messageId: string) => void saveAgentChat(messageId),
  };

  const renderDetailPane = (onClose?: () => void) => (
    <DetailPane
      snapshot={snapshot}
      active={activeCitation}
      onActivate={activateCitation}
      notes={notes}
      notesLoading={notesLoading}
      notesError={notesError}
      noteEditorOpen={noteEditorOpen}
      noteEditing={noteEditing}
      noteTitle={noteTitle}
      noteMarkdown={noteMarkdown}
      noteError={noteError}
      noteBusy={noteBusy}
      onNoteTitle={(value) => noteTitle.set(value)}
      onNoteMarkdown={(value) => noteMarkdown.set(value)}
      onSaveNote={() => void saveNoteEditor()}
      onCancelNote={() => {
        noteEditorOpen.set(false);
        noteError.set(null);
      }}
      onNewNote={openNewNote}
      onEditNote={openEditNote}
      onLinkNote={(note) => void linkNote(note)}
      tagsPanel={tagsPanel}
      relationsPanel={relationsPanel}
      agentPanel={agentPanelProps}
      request={inspectorRequest}
      onTabChange={(tab) => inspectorTab.set(tab)}
      onOpenReader={() => {
        const itemId = selectedItemId();
        if (itemId) openItem(itemId);
      }}
      onToggleArchive={toggleArchive}
      onToggleShortlist={toggleShortlist}
      onRetry={() => void retryCapture()}
      onRefresh={() => void refreshItem()}
      retrying={retryBusy}
      onClose={onClose}
    />
  );

  const renderDetailsButton = () => (
    <Button
      variant="secondary"
      size="sm"
      testID="details-button"
      expanded={detailOpen()}
      expandable
      accessibilityLabel={detailOpen() ? "Hide details" : "Show details"}
      onPress={() => detailOpen.update((open) => !open)}
    >
      <Text>
        {detailOpen() ? "Hide details" : "Details"}
      </Text>
    </Button>
  );

  const renderLibraryControls = () => (
    <LibraryControls
      filters={libraryFilters}
      savedViews={savedViews}
      tags={allTags}
      viewName={savedViewName}
      busy={savedViewsBusy}
      error={savedViewsError}
      onFilters={updateLibraryFilters}
      onViewName={(value) => savedViewName.set(value)}
      onSave={saveCurrentView}
      onApply={applySavedView}
      onPin={pinSavedView}
      onDelete={deleteSavedViewById}
      searchInputRef={(node) => {
        searchInput = node;
      }}
    />
  );

  return (
    <View testID="shell" class="flex-1 flex-col bg-background text-body">
      <View
        testID="title-bar"
        desktop={{ windowDrag: true }}
        style={{ height: titleBar().height }}
        class="flex-row items-stretch border-b border-border"
      >
        <View
          style={{ width: LEFT_PANE_WIDTH, paddingLeft: titleBar().left }}
          class="flex-row items-center gap-2 border-r border-sidebar-border bg-sidebar pr-3"
        >
          <Text class="text-body font-semibold text-sidebar-foreground">Max</Text>
          <Text class="text-sm text-muted-foreground">Reader</Text>
        </View>
        <View class="min-w-0 flex-1 flex-row items-center justify-end px-5">
          <Text class="text-sm text-muted-foreground">Stored on this Mac. No account, no sync.</Text>
        </View>
      </View>
      <View class="min-h-0 flex-1 flex-row">
      <View
        testID="left-pane"
        style={{ width: LEFT_PANE_WIDTH }}
        class="flex-col border-r border-sidebar-border bg-sidebar"
      >
        <Scroll testID="sidebar-scroll" class="min-h-0 flex-1">
        <View class="gap-2 px-2 pb-3">
          <Button
            ref={(node) => {
              captureTrigger = node;
            }}
            variant="outline"
            testID="capture-button"
            onPress={openCapture}
            class="w-full bg-raised"
          >
            <Text>Capture</Text>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            testID="capture-pdf-button"
            accessibilityLabel="Add PDF"
            loading={captureBusy()}
            disabled={captureBusy()}
            onPress={() => void pickPdf()}
            class="w-full"
          >
            <Text class="text-muted-foreground">Add PDF</Text>
          </Button>
          <SearchField
            value={() => libraryFilters().query ?? ""}
            onChange={(query) => updateLibraryFilters({ ...libraryFilters(), query })}
            onSubmit={() => showView("library")}
          />
        </View>
        <View class="gap-px px-2 pb-3">
          <NavigationButton label="Today" icon="today" testID="nav-today-button" selected={view() === "today"} count={today()?.entries.length} onPress={() => showView("today")} />
          <NavigationButton label="Inbox" icon="inbox" testID="nav-inbox-button" selected={view() === "inbox"} count={inboxItems().length} onPress={() => showView("inbox")} />
          <NavigationButton label="Timeline" icon="timeline" testID="nav-timeline-button" selected={view() === "timeline"} onPress={() => showView("timeline")} />
          <NavigationButton label="Library" icon="library" testID="nav-library-button" selected={destination() === "library"} count={items().length} onPress={() => showView("library")} />
          <NavigationButton label="Notes" icon="notes" testID="nav-notes-button" selected={view() === "notes"} count={notesPage()?.notes.length} onPress={() => showView("notes")} />
        </View>
        <View class="gap-1 px-2 pb-3">
          <MicroLabel label="Pinned" class="px-2 pb-1 text-muted-foreground" />
          <If when={savedViews().filter((saved) => saved.pinnedAtMs !== null).length === 0}>
            <Text class="px-2 text-sm text-muted-foreground">No pinned views</Text>
          </If>
          <Each of={savedViews().filter((saved) => saved.pinnedAtMs !== null)} key={(saved) => saved.id}>
            {(saved) => (
              <RowButton
                variant="ghost"
                size="sm"
                testID={`pinned-view-${saved().id}`}
                accessibilityLabel={`Pinned view: ${saved().name}`}
                selected={libraryFilters().savedViewId === saved().id}
                onPress={() => {
                  applySavedView(saved());
                  showView("library");
                }}
                layout="nav"
              >
                <View class="flex-row items-center gap-2">
                  <Icon name={saved().name === "Unread papers" ? "unread" : "tag"} selected={libraryFilters().savedViewId === saved().id} />
                  <Text class="text-body text-muted-foreground">{saved().name}</Text>
                </View>
              </RowButton>
            )}
          </Each>
        </View>
        <View class="gap-px px-2">
          <MicroLabel label="More" class="px-2 pb-1 pt-2 text-muted-foreground" />
          <NavigationButton label="Tags" icon="tag" testID="nav-tags-button" selected={destination() === "tags"} onPress={() => {
            showView("library");
            requestInspectorTab("tags");
          }} />
          <NavigationButton label="Review" icon="review" testID="nav-insights-button" selected={view() === "insights"} onPress={() => showView("insights")} />
          <NavigationButton label="Agent" testID="nav-agent-button" selected={view() === "agent"} onPress={() => showView("agent")} />
        </View>
        </Scroll>
      </View>

      <View testID="main-pane" class="min-w-0 flex-1 flex-col">
        {bootError() ? (
          <BootError
            message={bootError() ?? ""}
            onRetry={() => void boot()}
          />
        ) : view() === "today" ? (
          <TodayView
            snapshot={today}
            insights={insights}
            loading={todayLoading}
            error={todayError}
            busy={todayBusy}
            headerAccessory={!isWide() ? renderDetailsButton() : null}
            onOpen={openItem}
            onReview={() => showView("insights")}
            onMove={(itemId, delta) =>
              void runTodayMutation(() => moveTodayItem(itemId, delta), "Could not move item")
            }
            onHide={(itemId) =>
              void runTodayMutation(() => hideTodayItem(itemId), "Could not hide item")
            }
            onUnhide={(itemId) =>
              void runTodayMutation(() => unhideTodayItem(itemId), "Could not unhide item")
            }
            onDismissRecommendation={(recommendationId) =>
              void runTodayMutation(
                () => dismissRecommendation(recommendationId),
                "Could not dismiss recommendation",
              )
            }
          />
        ) : view() === "inbox" ? (
          <InboxView
            items={inboxItems}
            selectedId={selectedItemId}
            loading={inboxLoading}
            error={inboxError}
            headerAccessory={!isWide() ? renderDetailsButton() : null}
            onSelect={(itemId) => selectItem(itemId)}
          />
        ) : view() === "timeline" ? (
          <TimelineView
            snapshot={timeline}
            mode={timelineMode}
            loading={timelineLoading}
            error={timelineError}
            onModeChange={(mode) => {
              timelineMode.set(mode);
              void loadTimeline();
            }}
            onLoadMore={() => void loadTimeline(timeline()?.nextCursor ?? undefined)}
            onOpen={openItem}
          />
        ) : view() === "notes" ? (
          <NotesOverviewView
            overview={notesPage}
            loading={notesPageLoading}
            error={notesPageError}
            onOpenItem={openItem}
          />
        ) : view() === "insights" ? (
          <InsightsView
            snapshot={insights}
            loading={insightsLoading}
            error={insightsError}
          />
        ) : view() === "agent" ? (
          <AgentView
            {...agentPanelProps}
            items={items}
            selectedItemId={selectedItemId}
            onSelectItem={(itemId) => selectItem(itemId, true)}
            title={() => snapshot()?.item.title ?? "Select an item"}
            onOpen={() => {
              const itemId = selectedItemId();
              if (itemId) openItem(itemId);
            }}
          />
        ) : libraryDisplay() === "cards" ? (
          <LibraryView
            items={items}
            selectedId={selectedItemId}
            relationCounts={relationCounts}
            hasMore={libraryHasMore}
            busy={libraryBusy}
            controls={renderLibraryControls()}
            headerAccessory={!isWide() ? renderDetailsButton() : null}
            onSelect={(itemId) => selectItem(itemId)}
            onOpen={openItem}
            onLoadMore={() => void loadMoreItems()}
          />
        ) : (
          <ReaderPane
            snapshot={snapshot}
            loading={snapshotLoading}
            status={status}
            pending={pendingSelection}
            saving={savingSelection}
            onSurfaceRef={(view) => {
              surfaceView = view;
            }}
            onSelection={handleSelection}
            active={activeCitation}
            onSaveSelection={() => void savePendingSelection("selection")}
            onSaveAgentCitation={() => void savePendingSelection("agent")}
            onClearSelection={clearPendingSelection}
            onRetry={() => void retryCapture()}
            retrying={retryBusy}
            registerBlockView={(blockId, view) => {
              blockViews.set(blockId, view);
            }}
            headerAccessory={!isWide() ? renderDetailsButton() : null}
            readingControls={
              <ReadingControls
                snapshot={snapshot}
                busy={readingBusy}
                onCommand={(input) => void runReadingCommand(input)}
              />
            }
          />
        )}
      </View>

      {isWide() && (view() === "library" || view() === "today" || view() === "inbox") ? (
        <View
          testID="details-pane"
          style={{ width: DETAIL_PANE_WIDTH }}
          class="flex-col border-l border-border bg-card"
        >
          {renderDetailPane()}
        </View>
      ) : null}
      <Sheet
        open={!isWide() && detailOpen() && (view() === "library" || view() === "today" || view() === "inbox")}
        onOpenChange={({ open }) => detailOpen.set(open)}
        accessibilityLabel="Details"
      >
        <SheetContent
          side="right"
          showCloseButton={false}
          style={{ width: DETAIL_PANE_WIDTH }}
          overlayClass="bg-backdrop"
        >
          <View testID="details-overlay" style={{ width: DETAIL_PANE_WIDTH }} class="min-h-0 flex-1 flex-col bg-card">
            {renderDetailPane(() => detailOpen.set(false))}
          </View>
        </SheetContent>
      </Sheet>

      </View>

      <CaptureDialog
        open={captureOpen}
        value={captureValue}
        error={captureError}
        busy={captureBusy}
        onOpenChange={(open) => {
          captureOpen.set(open);
          if (!open) setTimeout(() => captureTrigger?.focus(), 0);
        }}
        onValue={(value) => captureValue.set(value)}
        onSubmit={() => void submitCapture()}
        onCancel={() => captureOpen.set(false)}
        onClose={() => {
          setTimeout(() => captureTrigger?.focus(), 0);
        }}
      />
    </View>
  );
}
