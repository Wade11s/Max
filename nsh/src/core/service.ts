import { GenerationStore, SCHEMA_VERSION, STORE_DURABILITY } from "./store";
import {
  blockAnchor,
  canonicalize,
  extractHtml,
  extractPdf,
  fetchDefault,
  FETCH_USER_AGENT,
  SANITIZER_ID,
  type Canonical,
  type Fetcher,
} from "./ingest";
import {
  CoreError,
  newBlockId,
  newContentId,
  newEventId,
  newNoteId,
  newMessageId,
  newRelationId,
  newResourceId,
  newTagAssignmentId,
  newTagAuditId,
  newTagDeleteProposalId,
  newTagId,
  newTagMergeId,
  newRecommendationId,
  newTaskId,
  newVersionId,
  newSavedViewId,
  foldSavedViewName,
  normalizeViewName,
  newRuneRange,
  normalizeTagName,
  isRelationType,
  isTaskActive,
  isTaskKind,
  isTaskState,
  nowMs,
  parseContentId,
  parseNoteId,
  parseResourceId,
  parseRelationId,
  parseTagAssignmentId,
  parseTagDeleteProposalId,
  parseTagId,
  parseTaskId,
  parseTagMergeId,
  parseVersionId,
  parseMessageId,
  parseSavedViewId,
  parseBlockId,
  runeArray,
  runeCount,
  sliceRuneArray,
  type AgentCitationInput,
  type AgentCitationInputAnchor,
  type AgentTask,
  type AgentTaskRecord,
  type AgentSettings,
  AGENT_PROVIDER,
  AGENT_DISCLOSURE_SETTING,
  AGENT_DEFAULT_SETTING_PREFIX,
  type AgentTagOperation,
  type AssignTagInput,
  type AssignTagOutcome,
  type CancelTaskInput,
  type CaptureOutcome,
  type ChatMessage,
  type ChatMessageRecord,
  type CitationAnchor,
  type ContentVersion,
  type CreateTagInput,
  type CompleteChatTaskInput,
  type CompleteChatTaskOutcome,
  type CompleteRelationsTaskInput,
  type CompleteRelationsTaskOutcome,
  type ConfirmTagDeleteProposalInput,
  type CompleteSummaryTaskInput,
  type CompleteSummaryTaskOutcome,
  type CreateTagOutcome,
  type DeleteTagInput,
  type DismissRelationInput,
  type FailTaskInput,
  type Document,
  type InsightsSnapshot,
  type ItemSummary,
  type LibraryStateV1,
  type LinkNoteInput,
  type ListChatMessagesInput,
  type ListItemsInput,
  type ListRelationCitationsInput,
  type ListRelationDismissalsInput,
  type ListRelationsInput,
  type ListSummariesInput,
  type ListTasksInput,
  type ListTagAssignmentsInput,
  type ListTagDeleteProposalsInput,
  type ListTagsInput,
  type MergeTagsInput,
  type MergeTagsOutcome,
  MAX_AGENT_TAG_OPERATIONS,
  MAX_RELATION_EVIDENCE_PER_SIDE,
  MAX_RELATION_PROPOSALS,
  MAX_RELATION_RECOMMENDATIONS,
  MAX_RECOMMENDATION_REASON_RUNES,
  MAX_TAG_OPERATION_REASON_RUNES,
  LIBRARY_PAGE_SIZE,
  type Note,
  type NoteLinkRecord,
  type NotesOverview,
  type NotesSnapshot,
  type OpenReport,
  type PinRelationInput,
  type ReconcileTasksOutcome,
  type RegenerateTaskInput,
  type ReaderSnapshot,
  type ReadingAction,
  type ReadingCommandInput,
  type Relation,
  type RelationCitationInput,
  type RelationCitationRecord,
  type RelationDismissal,
  type RelationOrigin,
  type RelationProposalInput,
  type RelationRecommendationInput,
  type TagOperationOutcome,
  type RelationRecord,
  type RenameTagInput,
  type SaveNoteInput,
  type SavedView,
  type SaveSavedViewInput,
  type SaveSavedViewOutcome,
  type SetSavedViewPinnedInput,
  type SetDefaultAgentInput,
  type DeleteSavedViewInput,
  type PutSettingInput,
  type SettingRecord,
  VIEW_CONTENT_TYPES,
  VIEW_READING_STATES,
  type StartTaskInput,
  type StreamTaskTextInput,
  type SubmitTaskInput,
  type SubmitTaskOutcome,
  type Summary,
  type SelectionInput,
  type SelectionOutcome,
  type SuggestRelationInput,
  type SuggestRelationOutcome,
  type SummaryClaimInput,
  type Tag,
  type TagAssignment,
  type TagAuditAction,
  type TagMerge,
  type TagOrigin,
  type TaskKind,
  type TagRecord,
  type TagDeleteProposalRecord,
  type ReadingRecommendationRecord,
  type TimelineSnapshot,
  type TodayEntry,
  type TodaySnapshot,
  type UnassignTagInput,
  type UndoTagMergeInput,
} from "./types";

export type ReaderServiceOptions = {
  fetcher?: Fetcher;
  nowMs?: () => number;
};

const MAX_LIST_ITEMS = LIBRARY_PAGE_SIZE;
const MAX_SNAPSHOT_BLOCKS = 120;
const MAX_ANCHORS = 50;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const MAX_TODAY_ORDER = 5000;
const MAX_TODAY_CANDIDATES = 201;
const MAX_TODAY_OVERRIDES = 201;
const TIMELINE_PAGE_SIZE = 100;
const MAX_TIMELINE_WEEKS = 26;
const MAX_TIMELINE_ACQUISITION_ROWS = 5001;
const MAX_NOTES = 50;
const MAX_NOTE_LINKS = 200;
const MAX_TAG_LIST_READS = 200;
const MAX_RELATION_LIST_READS = 200;
const MAX_AGENT_LIST_READS = 200;
const MAX_SAVED_VIEWS = 200;
const INTERRUPTED_ERROR_CODE = "interrupted";
const INTERRUPTED_ERROR_MESSAGE = "the app stopped while the task was running";
const MAX_MERGE_ASSIGNMENTS = 10000;
const DEFAULT_STALE_DAYS = 30;
const MAX_TODAY_RECOMMENDATIONS = 4;
const REVIEW_STALE_DAYS_SETTING = "review.stale_days";

type ContentItemRecord = LibraryStateV1["items"][number];

function markTriaged(item: ContentItemRecord, now: number): void {
  if (item.triagedAtMs === null) item.triagedAtMs = now;
}

function resolveTagOrigin(origin: TagOrigin | undefined): TagOrigin {
  if (origin === undefined) return "human";
  if (origin !== "human" && origin !== "agent") {
    throw CoreError.invalid(`tag origin ${String(origin)} is invalid`);
  }
  return origin;
}

function resolveRelationOrigin(
  origin: RelationOrigin | undefined,
): RelationOrigin {
  if (origin === undefined) return "human";
  if (origin !== "human" && origin !== "agent") {
    throw CoreError.invalid(`relation origin ${String(origin)} is invalid`);
  }
  return origin;
}

const RECOMMENDATION_KEYS = new Set(["targetId", "reason"]);
const TAG_OPERATION_KEYS: Record<AgentTagOperation["kind"], Set<string>> = {
  create: new Set(["kind", "name", "reason"]),
  assign: new Set(["kind", "name", "resourceId", "reason"]),
  merge: new Set(["kind", "source", "target", "reason"]),
  "delete-proposal": new Set(["kind", "name", "reason"]),
};

function rejectUnknownKeys(
  record: Record<string, unknown>,
  allowed: Set<string>,
  label: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw CoreError.invalid(`${label} has an unknown field "${key}"`);
    }
  }
}

function validateTagOperationReason(reason: unknown, label: string): string {
  if (typeof reason !== "string") {
    throw CoreError.invalid(`${label} reason must be a string`);
  }
  if (runeCount(reason) > MAX_TAG_OPERATION_REASON_RUNES) {
    throw CoreError.invalid(
      `${label} reason exceeds ${MAX_TAG_OPERATION_REASON_RUNES} runes`,
    );
  }
  return reason;
}

function normalizedOperationName(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw CoreError.invalid(`${label} tag name must be a string`);
  }
  try {
    return normalizeTagName(value);
  } catch (error) {
    const detail =
      error instanceof Error ? error.message.replace(/^invalid: /, "") : String(error);
    throw CoreError.invalid(`${label}: ${detail}`);
  }
}

function validateRelationRecommendations(
  input: RelationRecommendationInput[] | undefined,
): RelationRecommendationInput[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    throw CoreError.invalid("recommendations must be an array");
  }
  if (input.length > MAX_RELATION_RECOMMENDATIONS) {
    throw CoreError.invalid(
      `at most ${MAX_RELATION_RECOMMENDATIONS} recommendations are allowed`,
    );
  }
  const seen = new Set<string>();
  return input.map((raw, index) => {
    const label = `recommendation ${index + 1}`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw CoreError.invalid(`${label} is not an object`);
    }
    rejectUnknownKeys(
      raw as Record<string, unknown>,
      RECOMMENDATION_KEYS,
      label,
    );
    parseContentId(raw.targetId);
    if (typeof raw.reason !== "string" || raw.reason.trim() === "") {
      throw CoreError.invalid(`${label} reason is empty`);
    }
    if (runeCount(raw.reason) > MAX_RECOMMENDATION_REASON_RUNES) {
      throw CoreError.invalid(
        `${label} reason exceeds ${MAX_RECOMMENDATION_REASON_RUNES} runes`,
      );
    }
    if (seen.has(raw.targetId)) {
      throw CoreError.invalid(`${label} repeats a target`);
    }
    seen.add(raw.targetId);
    return { targetId: raw.targetId, reason: raw.reason };
  });
}

function validateAgentTagOperations(
  input: AgentTagOperation[] | undefined,
): AgentTagOperation[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    throw CoreError.invalid("tag operations must be an array");
  }
  const validated: AgentTagOperation[] = input.map((raw, index) => {
    const label = `tag operation ${index + 1}`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw CoreError.invalid(`${label} is not an object`);
    }
    const record = raw as Record<string, unknown>;
    switch (record.kind) {
      case "create": {
        rejectUnknownKeys(record, TAG_OPERATION_KEYS.create, label);
        return {
          kind: "create",
          name: normalizedOperationName(record.name, label),
          reason: validateTagOperationReason(record.reason ?? "", label),
        };
      }
      case "assign": {
        rejectUnknownKeys(record, TAG_OPERATION_KEYS.assign, label);
        if (typeof record.resourceId !== "string" || record.resourceId === "") {
          throw CoreError.invalid(`${label} has no resource`);
        }
        return {
          kind: "assign",
          name: normalizedOperationName(record.name, label),
          resourceId: record.resourceId,
          reason: validateTagOperationReason(record.reason ?? "", label),
        };
      }
      case "merge": {
        rejectUnknownKeys(record, TAG_OPERATION_KEYS.merge, label);
        const source = normalizedOperationName(record.source, label);
        const target = normalizedOperationName(record.target, label);
        if (source === target) {
          throw CoreError.invalid(
            `${label} cannot merge tag "${source}" into itself`,
          );
        }
        return {
          kind: "merge",
          source,
          target,
          reason: validateTagOperationReason(record.reason ?? "", label),
        };
      }
      case "delete-proposal": {
        rejectUnknownKeys(record, TAG_OPERATION_KEYS["delete-proposal"], label);
        return {
          kind: "delete-proposal",
          name: normalizedOperationName(record.name, label),
          reason: validateTagOperationReason(record.reason ?? "", label),
        };
      }
      default:
        throw CoreError.invalid(
          `${label} has an unknown kind "${String(record.kind)}"`,
        );
    }
  });
  if (validated.length > MAX_AGENT_TAG_OPERATIONS) {
    throw CoreError.invalid(
      `an Agent answer allows at most ${MAX_AGENT_TAG_OPERATIONS} tag operations`,
    );
  }
  const merged = new Set<string>();
  validated.forEach((op, index) => {
    if (op.kind !== "merge") return;
    const pair = `${op.source}\u0000${op.target}`;
    if (merged.has(pair)) {
      throw CoreError.invalid(`tag operation ${index + 1} repeats a merge`);
    }
    merged.add(pair);
  });
  return validated;
}

type RelationKeyFields = {
  fromResourceId: string;
  toResourceId: string;
  relationType: RelationRecord["relationType"];
  fromVersionId: string;
  toVersionId: string;
};

type TaskIdentityFields = {
  kind: string;
  agentId: string;
  provider: string;
  modelId: string;
  language: string;
  idempotencyKey: string;
  contentId: string;
};

function taskIdentityKey(fields: TaskIdentityFields): string {
  return JSON.stringify([
    fields.kind,
    fields.contentId,
    fields.agentId,
    fields.provider,
    fields.modelId,
    fields.language,
    fields.idempotencyKey,
  ]);
}

function validateTaskSubmission(input: SubmitTaskInput): void {
  if (typeof input?.kind !== "string" || !isTaskKind(input.kind)) {
    throw CoreError.invalid(`task kind ${String(input?.kind)} is invalid`);
  }
  parseContentId(input.contentId);
  for (const field of ["agentId", "provider", "modelId", "language", "idempotencyKey"] as const) {
    if (typeof input[field] !== "string" || input[field].trim() === "") {
      throw CoreError.invalid(`task ${field} is empty`);
    }
  }
  if (input.question !== undefined) {
    if (input.kind !== "chat" || typeof input.question !== "string" || input.question.trim() === "") {
      throw CoreError.invalid("chat question is empty or belongs to another task kind");
    }
    if (runeCount(input.question) > 2000) throw CoreError.invalid("chat question is too long");
  }
}

function relationKeyOf(fields: RelationKeyFields): string {
  return JSON.stringify([
    fields.fromResourceId,
    fields.toResourceId,
    fields.relationType,
    fields.fromVersionId,
    fields.toVersionId,
  ]);
}

function compareDesc(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0;
}

type ReadingTransition = (
  item: ContentItemRecord,
  input: ReadingCommandInput,
  now: number,
) => void;

const READING_TRANSITIONS: Record<ReadingAction, ReadingTransition> = {
  open: (item, _input, now) => {
    if (item.readingState === "unread") item.readingState = "reading";
    item.lastOpenedAtMs = now;
    markTriaged(item, now);
  },
  progress: (item, input) => {
    const bps = input.progressBps;
    if (bps === undefined) {
      throw CoreError.invalid("progress requires basis points");
    }
    if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
      throw CoreError.invalid("progress must be within 0..10000");
    }
    item.progressBps = bps;
  },
  finish: (item, input, now) => {
    if (item.readingState === "finished") {
      throw CoreError.conflict("content is already finished");
    }
    const completion: string = input.completionKind ?? "read";
    if (completion !== "read" && completion !== "skimmed") {
      throw CoreError.invalid("completion kind must be read or skimmed");
    }
    item.readingState = "finished";
    item.completionKind = completion;
    item.completedAtMs = now;
    item.progressBps = 10000;
    markTriaged(item, now);
  },
  reopen: (item) => {
    if (item.readingState !== "finished") {
      throw CoreError.conflict("content is not finished");
    }
    item.readingState = "reading";
    item.completionKind = "";
    item.completedAtMs = null;
  },
  archive: (item, input, now) => {
    const archived = input.archived ?? true;
    if (archived && item.archivedAtMs === null) {
      item.archivedAtMs = now;
      markTriaged(item, now);
    } else if (!archived) {
      item.archivedAtMs = null;
    }
  },
  shortlist: (item, input, now) => {
    const shortlisted = input.shortlisted ?? true;
    if (shortlisted && item.shortlistedAtMs === null) {
      item.shortlistedAtMs = now;
      markTriaged(item, now);
    } else if (!shortlisted) {
      item.shortlistedAtMs = null;
    }
  },
  plan: (item, input) => {
    const planned = input.plannedForMs ?? null;
    if (planned !== null && !Number.isInteger(planned)) {
      throw CoreError.invalid("plannedForMs must be an integer timestamp or null");
    }
    item.plannedForMs = planned;
  },
  triage: (item, _input, now) => {
    markTriaged(item, now);
  },
};

function readingMinutes(normalizedSize: number): number {
  if (normalizedSize <= 0) return 1;
  return Math.max(1, Math.floor((normalizedSize + 1199) / 1200));
}

function dayStartMs(ms: number): number {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return 0;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function weekStartMs(ms: number): number {
  const day = dayStartMs(ms);
  const date = new Date(day);
  if (Number.isNaN(date.getTime())) return 0;
  const daysFromMonday = (date.getUTCDay() + 6) % 7;
  return day - daysFromMonday * DAY_MS;
}

export class ReaderService {
  private store: GenerationStore | null = null;
  private openPromise: Promise<OpenReport> | null = null;
  private openDir: string | null = null;
  private openReport: OpenReport | null = null;
  private readonly fetcher: Fetcher;
  private readonly clock: () => number;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: ReaderServiceOptions = {}) {
    this.fetcher = options.fetcher ?? fetchDefault;
    this.clock = options.nowMs ?? nowMs;
  }

  get isOpen(): boolean {
    return this.store !== null;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private requireStore(): GenerationStore {
    if (this.store === null) {
      throw CoreError.invalid("ReaderCore.open must succeed before other calls");
    }
    return this.store;
  }

  private state(): LibraryStateV1 {
    return this.requireStore().state;
  }

  async open(dataDir: string): Promise<OpenReport> {
    if (this.openDir !== null && this.openDir !== dataDir) {
      throw CoreError.conflict(
        `ReaderService is already open for ${this.openDir}; refusing to switch to ${dataDir}`,
      );
    }
    if (this.openReport !== null) return this.openReport;
    if (this.openPromise !== null) return this.openPromise;
    const opening = this.enqueue(async () => {
      const store = new GenerationStore(dataDir);
      await store.open();
      this.store = store;
      await this.reconcileTasksLocked();
      const info = store.openInfo;
      const mode = info?.mode ?? "clean";
      const report: OpenReport = {
        dataDir: store.dataDir,
        schemaVersion: SCHEMA_VERSION,
        generation: store.generation,
        mode,
        integrity: mode === "recovered" ? "recovered" : "ok",
        foreignKeysClean: true,
        recoveryGeneration: info?.recoveryGeneration ?? null,
        durability: STORE_DURABILITY,
      };
      this.openReport = report;
      return report;
    });
    this.openDir = dataDir;
    this.openPromise = opening;
    try {
      return await opening;
    } catch (error) {
      if (this.openPromise === opening) {
        this.openPromise = null;
        this.openDir = null;
        this.openReport = null;
      }
      throw error;
    }
  }

  private itemSummary(
    state: LibraryStateV1,
    item: LibraryStateV1["items"][number],
  ): ItemSummary {
    const readable = this.readableVersion(state, item);
    const latest = this.latestVersion(state, item.id);
    const failure =
      latest !== null && latest.state === "failed"
        ? { code: latest.failureCode ?? "", message: latest.failureMessage ?? "" }
        : null;
    return {
      id: item.id,
      title: item.title,
      canonicalUrl: item.canonicalUrl,
      contentType: item.contentType,
      currentVersionId: item.currentVersionId,
      updatedAtMs: item.updatedAtMs,
      readingState: item.readingState,
      completionKind: item.completionKind,
      progressBps: item.progressBps,
      acquiredAtMs: item.acquiredAtMs,
      lastOpenedAtMs: item.lastOpenedAtMs,
      completedAtMs: item.completedAtMs,
      archivedAtMs: item.archivedAtMs,
      shortlistedAtMs: item.shortlistedAtMs,
      triagedAtMs: item.triagedAtMs,
      plannedForMs: item.plannedForMs,
      normalizedSize: readable ? readable.normalizedSize : 0,
      ...(latest !== null
        ? {
            latestVersionId: latest.id,
            latestOrdinal: latest.ordinal,
            latestVersionState: latest.state,
          }
        : {}),
      ...(failure !== null && failure.code !== ""
        ? { failureCode: failure.code, failureMessage: failure.message }
        : {}),
    };
  }

  private findItem(state: LibraryStateV1, itemId: string): LibraryStateV1["items"][number] {
    const item = state.items.find((candidate) => candidate.id === itemId);
    if (!item) throw CoreError.notFound(`content item ${itemId}`);
    return item;
  }

  private findVersion(state: LibraryStateV1, versionId: string): ContentVersion {
    const version = state.versions.find((candidate) => candidate.id === versionId);
    if (!version) throw CoreError.notFound(`version ${versionId}`);
    return version;
  }

  private latestVersion(
    state: LibraryStateV1,
    itemId: string,
  ): ContentVersion | null {
    const candidates = state.versions
      .filter((version) => version.contentId === itemId)
      .sort((a, b) => b.ordinal - a.ordinal || (a.id < b.id ? 1 : -1));
    return candidates.length === 0 ? null : candidates[0];
  }

  private latestSucceededVersionOrNull(
    state: LibraryStateV1,
    itemId: string,
  ): ContentVersion | null {
    const candidates = state.versions
      .filter((version) => version.contentId === itemId && version.state === "succeeded")
      .sort((a, b) => b.ordinal - a.ordinal || (a.id < b.id ? 1 : -1));
    return candidates.length === 0 ? null : candidates[0];
  }

  // The version a reader can display: the item's current version
  // when it succeeded, else the newest succeeded version for
  // items whose current pointer was never set. A failed attempt
  // is never readable and never replaces this version.
  private readableVersion(
    state: LibraryStateV1,
    item: LibraryStateV1["items"][number],
  ): ContentVersion | null {
    if (item.currentVersionId !== "") {
      const current = state.versions.find(
        (candidate) => candidate.id === item.currentVersionId,
      );
      return current !== undefined && current.state === "succeeded" ? current : null;
    }
    return this.latestSucceededVersionOrNull(state, item.id);
  }

  private findItemByCanonical(
    state: LibraryStateV1,
    canonical: Canonical,
  ): string | null {
    if (canonical.url !== "") {
      const byUrl = state.items.find((item) => item.canonicalUrl === canonical.url);
      if (byUrl) return byUrl.id;
    }
    for (const alias of canonical.aliases) {
      const version = [...state.versions]
        .filter((candidate) => candidate.aliases.includes(alias))
        .sort((a, b) => b.ordinal - a.ordinal)[0];
      if (version) return version.contentId;
    }
    return null;
  }

  private findItemByHash(state: LibraryStateV1, hash: string): string | null {
    const version = [...state.versions]
      .filter((candidate) => candidate.originalHash === hash)
      .sort((a, b) => b.ordinal - a.ordinal)[0];
    return version ? version.contentId : null;
  }

  async listItems(filter: string | ListItemsInput = ""): Promise<ItemSummary[]> {
    this.requireStore();
    const input: ListItemsInput = typeof filter === "string" ? { savedViewId: filter } : filter;
    if (!input || typeof input !== "object") throw CoreError.invalid("library filter is invalid");
    const savedViewId = input.savedViewId ?? "";
    if (typeof savedViewId !== "string") throw CoreError.invalid("saved view id must be a string");
    if (savedViewId !== "") parseSavedViewId(savedViewId);
    const state = this.state();
    const view = savedViewId === "" ? null : state.savedViews.find((candidate) => candidate.id === savedViewId);
    if (savedViewId !== "" && !view) throw CoreError.notFound(`saved view ${savedViewId}`);
    const contentType = input.contentType ?? view?.contentType ?? "";
    const readingState = input.readingState ?? view?.readingState ?? "";
    const tagId = input.tagId ?? view?.tagId ?? "";
    const sort = input.sort ?? view?.sort ?? "newest";
    if (typeof contentType !== "string" || (contentType !== "" && !VIEW_CONTENT_TYPES.has(contentType))) throw CoreError.invalid("library content type is invalid");
    if (typeof readingState !== "string" || (readingState !== "" && !VIEW_READING_STATES.has(readingState))) throw CoreError.invalid("library reading state is invalid");
    if (typeof tagId !== "string") throw CoreError.invalid("library tag id is invalid");
    if (tagId !== "") parseTagId(tagId);
    if (sort !== "newest" && sort !== "oldest") throw CoreError.invalid("library sort is invalid");
    const offset = input.offset ?? 0;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0) {
      throw CoreError.invalid("library offset must be a non-negative integer");
    }
    const triaged = input.triaged;
    if (triaged !== undefined && typeof triaged !== "boolean") {
      throw CoreError.invalid("library triaged filter must be a boolean");
    }
    const query = input.query ?? "";
    if (typeof query !== "string") throw CoreError.invalid("library query must be a string");
    const needle = query.trim().toLowerCase();
    const taggedItems = tagId
      ? new Set(state.tagAssignments.filter((assignment) => assignment.tagId === tagId).map((assignment) => assignment.resourceId))
      : null;
    const direction = sort === "oldest" ? 1 : -1;
    return [...state.items]
      .filter((item) =>
        (contentType === "" || item.contentType === contentType) &&
        (readingState === "" || item.readingState === readingState) &&
        (triaged === undefined || (item.triagedAtMs !== null) === triaged) &&
        (!taggedItems || taggedItems.has(item.id)) &&
        (needle === "" ||
          [item.title, item.author, item.source, item.canonicalUrl].some((field) =>
            field.toLowerCase().includes(needle))))
      .sort((a, b) => direction * (a.acquiredAtMs - b.acquiredAtMs) || direction * (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(offset, offset + MAX_LIST_ITEMS)
      .map((item) => this.itemSummary(state, item));
  }

  private async duplicateOutcome(itemId: string): Promise<CaptureOutcome> {
    const state = this.state();
    const item = this.findItem(state, itemId);
    const latest = this.latestVersion(state, itemId);
    const readable = this.readableVersion(state, item);
    const failure =
      latest !== null && latest.state === "failed"
        ? { code: latest.failureCode ?? "", message: latest.failureMessage ?? "" }
        : null;
    const failureFields =
      failure !== null && failure.code !== ""
        ? { failed: true, failureCode: failure.code, failureMessage: failure.message }
        : {};
    if (readable !== null) {
      const normalized = await this.requireStore().blobText(readable.normalizedHash);
      return {
        item: this.itemSummary(state, item),
        versionId: readable.id,
        ordinal: readable.ordinal,
        duplicate: true,
        normalizedHash: readable.normalizedHash,
        normalizedChars: runeCount(normalized),
        invalidations: ["items", `reader:${itemId}`],
        ...failureFields,
      };
    }
    if (latest !== null) {
      return {
        item: this.itemSummary(state, item),
        versionId: latest.id,
        ordinal: latest.ordinal,
        duplicate: true,
        normalizedHash: "",
        normalizedChars: 0,
        invalidations: ["items", `reader:${itemId}`],
        ...failureFields,
      };
    }
    throw CoreError.notFound("no successful version");
  }

  private failureDetail(
    error: unknown,
    fallbackCode: string,
  ): { code: string; message: string } {
    let code = fallbackCode;
    let message = error instanceof Error ? error.message : String(error);
    const coded =
      error instanceof CoreError
        ? error
        : typeof error === "object" &&
            error !== null &&
            "code" in error &&
            typeof (error as { code: unknown }).code === "string" &&
            "message" in error &&
            typeof (error as { message: unknown }).message === "string"
          ? (error as { code: string; message: string })
          : null;
    if (coded !== null) {
      code = coded.code !== "" ? coded.code : fallbackCode;
      message = coded.message;
      const prefix = `${code}: `;
      if (message.startsWith(prefix)) message = message.slice(prefix.length);
    }
    if (code === "http_status") {
      const status = /HTTP (\d{3})/u.exec(message)?.[1];
      if (status === "401" || status === "402" || status === "403") {
        code = "restricted";
      } else if (status === "404" || status === "410") {
        code = "not_found";
      } else if (status === "429") {
        code = "rate_limited";
      } else {
        code = "http_error";
      }
    }
    return { code, message };
  }

  private titleForUrl(canonical: Canonical): string {
    try {
      const segments = new URL(canonical.url).pathname
        .split("/")
        .filter((segment) => segment !== "");
      const last = segments.length > 0 ? segments[segments.length - 1] : "";
      if (last !== "") {
        try {
          return decodeURIComponent(last);
        } catch {
          return last;
        }
      }
    } catch {
      // Keep the source label.
    }
    return canonical.source !== "" ? canonical.source : canonical.url || "Untitled";
  }

  private parseRetrieval(raw: string): { capture?: string; fetch_url?: string; final_url?: string } {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null) {
        return parsed as { capture?: string; fetch_url?: string; final_url?: string };
      }
    } catch {
      // A retrieval blob that does not parse carries no retry address.
    }
    return {};
  }

  // Records one immutable failed attempt. With no original bytes
  // (a fetch failure) the version holds no blob; with bytes (an
  // extraction failure) it holds the original. Either way the
  // item's current version and reading state stay untouched, so
  // a failed retry preserves the last readable version.
  private async storeFailedVersion(input: {
    existingItemId?: string | null;
    canonicalUrl: string;
    title: string;
    source: string;
    contentType: string;
    aliases: string[];
    retrieval: string;
    originalBytes?: Uint8Array;
    originalMediaType?: string;
    failureCode: string;
    failureMessage: string;
  }): Promise<CaptureOutcome> {
    const store = this.requireStore();
    const original =
      input.originalBytes !== undefined
        ? await store.putBlob(input.originalBytes, input.originalMediaType ?? "text/html")
        : null;
    const now = this.clock();
    const aliases = [...new Set([...input.aliases, input.canonicalUrl])]
      .filter((alias) => alias !== "")
      .sort();
    const outcome = await store.transact((draft) => {
      const existingId =
        input.existingItemId ??
        (input.canonicalUrl === ""
          ? null
          : (draft.items.find((item) => item.canonicalUrl === input.canonicalUrl)?.id ?? null));
      const itemId = existingId ?? newContentId();
      if (existingId === null) {
        draft.items.push({
          id: itemId,
          title: input.title,
          author: "",
          source: input.source,
          canonicalUrl: input.canonicalUrl,
          contentType: input.contentType,
          currentVersionId: "",
          readingState: "unread",
          completionKind: "",
          progressBps: 0,
          acquiredAtMs: now,
          updatedAtMs: now,
          lastOpenedAtMs: null,
          completedAtMs: null,
          archivedAtMs: null,
          shortlistedAtMs: null,
          triagedAtMs: null,
          plannedForMs: null,
        });
      }
      const ordinal =
        draft.versions
          .filter((version) => version.contentId === itemId)
          .reduce((max, version) => Math.max(max, version.ordinal), 0) + 1;
      const versionId = newVersionId();
      draft.versions.push({
        id: versionId,
        contentId: itemId,
        ordinal,
        state: "failed",
        originalHash: original?.hash ?? "",
        originalSize: original?.size ?? 0,
        originalMediaType: original?.mediaType ?? "",
        normalizedHash: "",
        normalizedSize: 0,
        normalizedMediaType: "",
        parser: "none",
        sanitizer: SANITIZER_ID,
        retrieval: input.retrieval,
        aliases,
        createdAtMs: now,
        finalizedAtMs: now,
        failureCode: input.failureCode,
        failureMessage: input.failureMessage,
      });
      if (existingId !== null) {
        const item = draft.items.find((candidate) => candidate.id === itemId);
        if (item) item.updatedAtMs = now;
      }
      return { itemId, versionId, ordinal };
    });
    const state = this.state();
    const item = this.findItem(state, outcome.itemId);
    return {
      item: this.itemSummary(state, item),
      versionId: outcome.versionId,
      ordinal: outcome.ordinal,
      duplicate: false,
      normalizedHash: "",
      normalizedChars: 0,
      invalidations: ["items", `reader:${outcome.itemId}`],
      failed: true,
      failureCode: input.failureCode,
      failureMessage: input.failureMessage,
    };
  }

  async captureUrl(rawUrl: string, contentType?: string): Promise<CaptureOutcome> {
    this.requireStore();
    if (
      contentType !== undefined &&
      contentType !== "" &&
      !VIEW_CONTENT_TYPES.has(contentType)
    ) {
      throw CoreError.invalid(`content type ${String(contentType)} is invalid`);
    }
    return this.enqueue(async () => {
      let canonical = canonicalize(rawUrl);
      if (contentType !== undefined && contentType !== "") {
        canonical = { ...canonical, contentType };
      }
      const existing = this.findItemByCanonical(this.state(), canonical);
      if (existing !== null) return this.duplicateOutcome(existing);
      return this.captureCanonicalUrl(canonical, false, null);
    });
  }

  async retryVersion(itemId: string): Promise<CaptureOutcome> {
    this.requireStore();
    parseContentId(itemId);
    return this.enqueue(async () => {
      const state = this.state();
      const item = this.findItem(state, itemId);
      const latest = this.latestVersion(state, itemId);
      if (item.canonicalUrl !== "") {
        const retrieval = this.parseRetrieval(latest?.retrieval ?? "");
        const source =
          typeof retrieval.fetch_url === "string" && retrieval.fetch_url !== ""
            ? retrieval.fetch_url
            : item.canonicalUrl;
        let canonical = canonicalize(source);
        if (VIEW_CONTENT_TYPES.has(item.contentType)) {
          canonical = { ...canonical, contentType: item.contentType };
        }
        return this.captureCanonicalUrl(canonical, true, item.id);
      }
      if (latest !== null && latest.originalHash !== "") {
        return this.retryFileVersion(item, latest);
      }
      throw CoreError.invalid("this item has no URL to retry");
    });
  }

  private async retryFileVersion(
    item: ContentItemRecord,
    latest: ContentVersion,
  ): Promise<CaptureOutcome> {
    const store = this.requireStore();
    let bytes: Uint8Array;
    try {
      bytes = await store.blobBytes(latest.originalHash);
    } catch {
      return this.storeFailedVersion({
        existingItemId: item.id,
        canonicalUrl: item.canonicalUrl,
        title: item.title,
        source: item.source,
        contentType: item.contentType,
        aliases: latest.aliases,
        retrieval: latest.retrieval,
        failureCode: "original_missing",
        failureMessage: "the original file is missing",
      });
    }
    const now = this.clock();
    let document: Document;
    try {
      document = await extractPdf(bytes, item.contentType || "paper", "", now);
    } catch (error) {
      const failure = this.failureDetail(error, "extraction_failed");
      return this.storeFailedVersion({
        existingItemId: item.id,
        canonicalUrl: item.canonicalUrl,
        title: item.title,
        source: item.source,
        contentType: item.contentType,
        aliases: latest.aliases,
        retrieval: latest.retrieval,
        originalBytes: bytes,
        originalMediaType: latest.originalMediaType || "application/pdf",
        failureCode: failure.code,
        failureMessage: failure.message,
      });
    }
    if (document.title === "PDF document") document.title = item.title;
    const canonical: Canonical = {
      url: "",
      fetchUrl: "",
      aliases: [],
      contentType: item.contentType || "paper",
      source: "",
    };
    return this.storeDocument(canonical, bytes, document, true, item.id);
  }

  private async captureCanonicalUrl(
    canonical: Canonical,
    forceNewVersion: boolean,
    existingItemId: string | null,
  ): Promise<CaptureOutcome> {
    let fetched: Awaited<ReturnType<Fetcher>>;
    try {
      fetched = await this.fetcher(canonical.fetchUrl, FETCH_USER_AGENT);
    } catch (error) {
      const failure = this.failureDetail(error, "fetch_failed");
      return this.storeFailedVersion({
        existingItemId,
        canonicalUrl: canonical.url,
        title: this.titleForUrl(canonical),
        source: canonical.source,
        contentType: canonical.contentType,
        aliases: canonical.aliases,
        retrieval: JSON.stringify({
          capture: "url",
          final_url: canonical.url,
          fetch_url: canonical.fetchUrl,
        }),
        failureCode: failure.code,
        failureMessage: failure.message,
      });
    }
    let finalCanonical: Canonical;
    try {
      finalCanonical = canonicalize(fetched.finalUrl);
    } catch {
      finalCanonical = canonical;
    }
    if (canonical.contentType !== "" && VIEW_CONTENT_TYPES.has(canonical.contentType)) {
      finalCanonical = { ...finalCanonical, contentType: canonical.contentType };
    }
    const mergedAliases = [
      ...new Set([...finalCanonical.aliases, ...canonical.aliases, canonical.url]),
    ].sort();
    finalCanonical = { ...finalCanonical, aliases: mergedAliases };
    if (!forceNewVersion && existingItemId === null) {
      const byFinal = this.findItemByCanonical(this.state(), finalCanonical);
      if (byFinal !== null) return this.duplicateOutcome(byFinal);
    }
    const isPdf =
      fetched.mediaType.toLowerCase() === "application/pdf" ||
      (fetched.bytes[0] === 0x25 &&
        fetched.bytes[1] === 0x50 &&
        fetched.bytes[2] === 0x44 &&
        fetched.bytes[3] === 0x46);
    const originalMediaType = isPdf ? "application/pdf" : "text/html";
    const now = this.clock();
    let document: Document;
    try {
      document = isPdf
        ? await extractPdf(fetched.bytes, finalCanonical.contentType, finalCanonical.fetchUrl, now)
        : extractHtml(fetched.bytes, finalCanonical.fetchUrl, finalCanonical.contentType, now);
    } catch (error) {
      const failure = this.failureDetail(error, "extraction_failed");
      if (!forceNewVersion && existingItemId === null) {
        const original = await this.requireStore().putBlob(fetched.bytes, originalMediaType);
        const byHash = this.findItemByHash(this.state(), original.hash);
        if (byHash !== null) return this.duplicateOutcome(byHash);
      }
      return this.storeFailedVersion({
        existingItemId,
        canonicalUrl: finalCanonical.url,
        title: this.titleForUrl(finalCanonical),
        source: finalCanonical.source,
        contentType: finalCanonical.contentType,
        aliases: mergedAliases,
        retrieval: JSON.stringify({
          capture: "url",
          final_url: finalCanonical.url,
          content_type: fetched.mediaType,
          fetch_url: fetched.finalUrl,
        }),
        originalBytes: fetched.bytes,
        originalMediaType,
        failureCode: failure.code,
        failureMessage: failure.message,
      });
    }
    return this.storeDocument(finalCanonical, fetched.bytes, document, forceNewVersion, existingItemId);
  }

  async capturePdf(bytes: Uint8Array, fileName: string): Promise<CaptureOutcome> {
    this.requireStore();
    return this.enqueue(async () => {
      const now = this.clock();
      let document: Document;
      try {
        document = await extractPdf(bytes, "paper", "", now);
      } catch (error) {
        const failure = this.failureDetail(error, "extraction_failed");
        const original = await this.requireStore().putBlob(bytes, "application/pdf");
        const byHash = this.findItemByHash(this.state(), original.hash);
        if (byHash !== null) return this.duplicateOutcome(byHash);
        const title = fileName.trim() !== "" ? fileName.trim() : "PDF document";
        return this.storeFailedVersion({
          existingItemId: null,
          canonicalUrl: "",
          title,
          source: "",
          contentType: "paper",
          aliases: [],
          retrieval: JSON.stringify({
            capture: "file",
            final_url: "",
            content_type: "application/pdf",
          }),
          originalBytes: bytes,
          originalMediaType: "application/pdf",
          failureCode: failure.code,
          failureMessage: failure.message,
        });
      }
      if (document.title === "PDF document" && fileName.trim() !== "") {
        document.title = fileName.trim();
      }
      const canonical: Canonical = {
        url: "",
        fetchUrl: "",
        aliases: [],
        contentType: "paper",
        source: "",
      };
      return this.storeDocument(canonical, bytes, document, false);
    });
  }

  private async storeDocument(
    canonical: Canonical,
    originalBytes: Uint8Array,
    document: Document,
    forceNewVersion: boolean,
    existingItemId?: string | null,
  ): Promise<CaptureOutcome> {
    const store = this.requireStore();
    const mediaType = document.sourceKind === "html" ? "text/html" : "application/pdf";
    const original = await store.putBlob(originalBytes, mediaType);
    if (!forceNewVersion) {
      const byHash = this.findItemByHash(this.state(), original.hash);
      if (byHash !== null) return this.duplicateOutcome(byHash);
    }
    const normalized = await store.putBlob(
      new TextEncoder().encode(document.text),
      "text/plain",
    );
    const now = this.clock();

    const outcome = await store.transact((draft) => {
      if (!forceNewVersion) {
        const byUrl = this.findItemByCanonical(draft, canonical);
        if (byUrl !== null) {
          throw new DuplicateSignal(byUrl);
        }
        const byHash = this.findItemByHash(draft, original.hash);
        if (byHash !== null) {
          throw new DuplicateSignal(byHash);
        }
      }
      const existingId =
        existingItemId ??
        (canonical.url === "" ? null : this.findItemByCanonical(draft, canonical));
      const itemId = existingId ?? newContentId();
      if (existingId === null) {
        draft.items.push({
          id: itemId,
          title: document.title,
          author: document.author,
          source: document.source,
          canonicalUrl: canonical.url,
          contentType: document.contentType,
          currentVersionId: "",
          readingState: "unread",
          completionKind: "",
          progressBps: 0,
          acquiredAtMs: now,
          updatedAtMs: now,
          lastOpenedAtMs: null,
          completedAtMs: null,
          archivedAtMs: null,
          shortlistedAtMs: null,
          triagedAtMs: null,
          plannedForMs: null,
        });
      }
      const ordinal =
        draft.versions
          .filter((version) => version.contentId === itemId)
          .reduce((max, version) => Math.max(max, version.ordinal), 0) + 1;
      const versionId = newVersionId();
      const aliases = [...new Set([...canonical.aliases, canonical.url])]
        .filter((alias) => alias !== "")
        .sort();
      draft.versions.push({
        id: versionId,
        contentId: itemId,
        ordinal,
        state: "succeeded",
        originalHash: original.hash,
        originalSize: original.size,
        originalMediaType: original.mediaType,
        normalizedHash: normalized.hash,
        normalizedSize: normalized.size,
        normalizedMediaType: "text/plain",
        parser: document.parser,
        sanitizer: document.sanitizer,
        retrieval: document.retrieval,
        aliases,
        createdAtMs: now,
        finalizedAtMs: now,
      });
      const prefix = document.sourceKind === "html" ? "html" : "pdf";
      let offset = 0;
      document.paragraphs.forEach((paragraph, index) => {
        if (paragraph.text === "") {
          throw CoreError.invalid("document paragraph is empty");
        }
        const length = runeCount(paragraph.text);
        draft.blocks.push({
          id: newBlockId(),
          versionId,
          contentId: itemId,
          ordinal: index,
          kind: paragraph.kind,
          startRune: offset,
          endRune: offset + length,
          page: paragraph.page,
          anchor: blockAnchor(prefix, index, paragraph.text),
        });
        offset = offset + length + 2;
      });
      const item = draft.items.find((candidate) => candidate.id === itemId);
      if (!item) throw CoreError.store("capture item disappeared inside its transaction");
      item.currentVersionId = versionId;
      item.title = document.title;
      item.author = document.author;
      item.source = document.source;
      item.updatedAtMs = now;
      return { itemId, versionId, ordinal };
    }).catch((error: unknown) => {
      if (error instanceof DuplicateSignal) return error;
      throw error;
    });
    if (outcome instanceof DuplicateSignal) {
      return this.duplicateOutcome(outcome.itemId);
    }
    const state = this.state();
    const item = this.findItem(state, outcome.itemId);
    return {
      item: this.itemSummary(state, item),
      versionId: outcome.versionId,
      ordinal: outcome.ordinal,
      duplicate: false,
      normalizedHash: normalized.hash,
      normalizedChars: runeCount(document.text),
      invalidations: ["items", `reader:${outcome.itemId}`],
    };
  }

  async readerSnapshot(itemId: string): Promise<ReaderSnapshot> {
    this.requireStore();
    const state = this.state();
    const item = this.findItem(state, itemId);
    const latest = this.latestVersion(state, itemId);
    const readable = this.readableVersion(state, item);
    const version = readable ?? latest;
    if (version === null) {
      throw CoreError.notFound("no successful version");
    }
    const normalized =
      readable !== null
        ? await this.requireStore().blobText(readable.normalizedHash)
        : "";
    const runes = runeArray(normalized);
    const ordered = state.blocks
      .filter((block) => block.versionId === version.id)
      .sort((a, b) => a.ordinal - b.ordinal || (a.id < b.id ? -1 : 1));
    const hasMoreBlocks = ordered.length > MAX_SNAPSHOT_BLOCKS;
    const blocks = ordered.slice(0, MAX_SNAPSHOT_BLOCKS).map((block) => {
      if (block.endRune > runes.length || block.startRune >= block.endRune) {
        throw CoreError.store(`block ${block.id} has an invalid range`);
      }
      const text = sliceRuneArray(runes, block.startRune, block.endRune);
      if (text === "") {
        throw CoreError.store(`block ${block.id} has an invalid range`);
      }
      return {
        id: block.id,
        versionId: block.versionId,
        ordinal: block.ordinal,
        kind: block.kind,
        text,
        startRune: block.startRune,
        endRune: block.endRune,
        page: block.page,
        anchor: block.anchor,
      };
    });

    const passages = state.passages
      .map((passage, index) => ({ passage, index }))
      .filter((entry) => entry.passage.contentId === itemId)
      .sort((a, b) => b.passage.createdAtMs - a.passage.createdAtMs || b.index - a.index)
      .slice(0, MAX_ANCHORS)
      .map((entry) => toAnchor(entry.passage));

    const agentCitations = state.agentCitations
      .map((citation, index) => ({ citation, index }))
      .filter((entry) => entry.citation.contentId === itemId)
      .sort((a, b) => b.citation.createdAtMs - a.citation.createdAtMs || b.index - a.index)
      .slice(0, MAX_ANCHORS)
      .map((entry) => toAnchor(entry.citation));

    return {
      item: this.itemSummary(state, item),
      versionId: version.id,
      ordinal: version.ordinal,
      normalizedHash: readable !== null ? readable.normalizedHash : "",
      blocks,
      passages,
      agentCitations,
      hasMoreBlocks,
      totalBlocks: ordered.length,
      readable: readable !== null,
      ...(latest !== null
        ? {
            latestVersionId: latest.id,
            latestOrdinal: latest.ordinal,
            latestVersionState: latest.state,
          }
        : {}),
      ...(latest !== null && latest.state === "failed" && (latest.failureCode ?? "") !== ""
        ? {
            failureCode: latest.failureCode ?? "",
            failureMessage: latest.failureMessage ?? "",
          }
        : {}),
    };
  }

  private async buildAnchor(
    input: SelectionInput,
    quoteOverride?: string,
  ): Promise<CitationAnchor> {
    parseContentId(input.itemId);
    parseVersionId(input.versionId);
    parseBlockId(input.blockId);
    const state = this.state();
    const block = state.blocks.find((candidate) => candidate.id === input.blockId);
    if (!block) throw CoreError.notFound(`block ${input.blockId}`);
    if (block.contentId !== input.itemId || block.versionId !== input.versionId) {
      throw CoreError.conflict("selection block does not belong to the item version");
    }
    const version = this.findVersion(state, input.versionId);
    if (version.contentId !== input.itemId) {
      throw CoreError.conflict("version does not belong to the item");
    }
    if (version.state !== "succeeded") {
      throw CoreError.conflict("citations require a finalized successful version");
    }
    const range = newRuneRange(input.startRune, input.endRune);
    if (range.start < block.startRune || range.end > block.endRune) {
      throw CoreError.invalid(
        `range ${range.start}..${range.end} is outside block ${block.startRune}..${block.endRune}`,
      );
    }
    const normalized = await this.requireStore().blobText(version.normalizedHash);
    const runes = runeArray(normalized);
    const quote = sliceRuneArray(runes, range.start, range.end);
    const blockQuote = sliceRuneArray(runes, block.startRune, block.endRune);
    const localQuote = sliceRuneArray(
      runeArray(blockQuote),
      range.start - block.startRune,
      range.end - block.startRune,
    );
    if (localQuote !== quote) {
      throw CoreError.conflict("selection quote does not match its block");
    }
    if (quoteOverride !== undefined && quoteOverride !== quote) {
      throw CoreError.conflict("citation quote does not match the normalized range");
    }
    return {
      versionId: input.versionId,
      blockId: input.blockId,
      startRune: input.startRune,
      endRune: input.endRune,
      quote,
      page: block.page,
    };
  }

  async readingCommand(input: ReadingCommandInput): Promise<ReaderSnapshot> {
    this.requireStore();
    parseContentId(input.itemId);
    return this.enqueue(async () => {
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        const item = this.findItem(draft, input.itemId);
        const action = input.action as string;
        const transition = Object.hasOwn(READING_TRANSITIONS, action)
          ? READING_TRANSITIONS[action as ReadingAction]
          : undefined;
        if (transition === undefined) {
          throw CoreError.invalid(`unknown reading action ${String(input.action)}`);
        }
        transition(item, input, now);
        item.updatedAtMs = now;
        draft.readingEvents.push({
          id: newEventId(),
          contentId: item.id,
          kind: input.action,
          atMs: now,
          state: item.readingState,
          completionKind: item.completionKind,
          progressBps: item.progressBps,
          archived: item.archivedAtMs !== null,
          shortlisted: item.shortlistedAtMs !== null,
        });
      });
      return this.readerSnapshot(input.itemId);
    });
  }

  async saveSelection(input: SelectionInput): Promise<SelectionOutcome> {
    this.requireStore();
    return this.enqueue(async () => {
      const anchor = await this.buildAnchor(input);
      const resourceId = newResourceId();
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        draft.passages.push({
          resourceId,
          contentId: input.itemId,
          versionId: input.versionId,
          blockId: input.blockId,
          quote: anchor.quote,
          startRune: anchor.startRune,
          endRune: anchor.endRune,
          page: anchor.page,
          createdAtMs: now,
        });
      });
      return {
        resourceId,
        anchor,
        revision: now,
        invalidations: [`reader:${input.itemId}`],
      };
    });
  }

  async saveAgentCitation(input: AgentCitationInput): Promise<SelectionOutcome> {
    this.requireStore();
    if (input.claimText.trim() === "") {
      throw CoreError.invalid("citation claim text is empty");
    }
    return this.enqueue(async () => {
      const selection: SelectionInput = {
        itemId: input.itemId,
        versionId: input.versionId,
        blockId: input.blockId,
        startRune: input.startRune,
        endRune: input.endRune,
      };
      const anchor = await this.buildAnchor(selection);
      const resourceId = newResourceId();
      const taskId = newTaskId();
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        draft.agentCitations.push({
          resourceId,
          taskId,
          contentId: selection.itemId,
          versionId: selection.versionId,
          blockId: selection.blockId,
          quote: anchor.quote,
          startRune: anchor.startRune,
          endRune: anchor.endRune,
          page: anchor.page,
          claimText: input.claimText,
          createdAtMs: now,
        });
      });
      return {
        resourceId,
        anchor,
        revision: now,
        invalidations: [`reader:${selection.itemId}`],
      };
    });
  }

  private todaySlots(state: LibraryStateV1): TodaySlot[] {
    const continueItems = state.items
      .filter(
        (item) =>
          item.readingState === "reading" && item.lastOpenedAtMs !== null,
      )
      .sort(
        (a, b) =>
          (b.lastOpenedAtMs ?? 0) - (a.lastOpenedAtMs ?? 0) ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(0, MAX_TODAY_CANDIDATES);
    const shortlistItems = state.items
      .filter(
        (item) => item.shortlistedAtMs !== null && item.archivedAtMs === null,
      )
      .sort(
        (a, b) =>
          b.acquiredAtMs - a.acquiredAtMs ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(0, MAX_TODAY_CANDIDATES);
    const candidates: TodaySlot[] = [];
    const candidateById = new Map<string, TodaySlot>();
    const addCandidate = (item: ContentItemRecord, source: string): void => {
      if (candidateById.has(item.id)) return;
      const slot: TodaySlot = { item, source, hidden: false };
      candidateById.set(item.id, slot);
      candidates.push(slot);
    };
    for (const item of continueItems) addCandidate(item, "continue");
    for (const item of shortlistItems) addCandidate(item, "shortlist");

    const overrides = [...state.todayOverrides]
      .sort(
        (a, b) =>
          a.position - b.position ||
          (a.contentId < b.contentId ? -1 : a.contentId > b.contentId ? 1 : 0),
      )
      .slice(0, MAX_TODAY_OVERRIDES);
    const slots: TodaySlot[] = [];
    const placed = new Set<string>();
    for (const override of overrides) {
      const candidate = candidateById.get(override.contentId);
      if (candidate === undefined) continue;
      placed.add(override.contentId);
      slots.push({
        item: candidate.item,
        source: candidate.source,
        hidden: override.hiddenAtMs !== null,
      });
    }
    for (const candidate of candidates) {
      if (!placed.has(candidate.item.id)) slots.push(candidate);
    }
    return slots;
  }

  private todayEntry(
    state: LibraryStateV1,
    slot: TodaySlot,
  ): TodayEntry {
    return {
      item: this.itemSummary(state, slot.item),
      source: slot.source,
      reason: "",
      recommendationId: null,
    };
  }

  private buildTodaySnapshot(
    state: LibraryStateV1,
    slots?: TodaySlot[],
  ): TodaySnapshot {
    const sequence = slots ?? this.todaySlots(state);
    const entries: TodayEntry[] = [];
    const hidden: TodayEntry[] = [];
    let totalMinutes = 0;
    for (const slot of sequence) {
      const entry = this.todayEntry(state, slot);
      if (slot.hidden) {
        hidden.push(entry);
      } else {
        totalMinutes += readingMinutes(entry.item.normalizedSize ?? 0);
        entries.push(entry);
      }
    }
    const visible = new Set([...entries, ...hidden].map((entry) => entry.item.id));
    const recommendations = [...(state.readingRecommendations ?? [])]
      .filter((recommendation) => recommendation.status === "suggested")
      .sort((a, b) => b.createdAtMs - a.createdAtMs || (a.id < b.id ? 1 : -1))
      .flatMap((recommendation) => {
        if (visible.has(recommendation.contentId)) return [];
        const item = state.items.find((candidate) => candidate.id === recommendation.contentId);
        if (!item) return [];
        return [
          {
            item: this.itemSummary(state, item),
            source: "agent",
            reason: recommendation.reason,
            recommendationId: recommendation.id,
          },
        ];
      })
      .slice(0, MAX_TODAY_RECOMMENDATIONS);
    return {
      entries,
      hidden,
      recommendations,
      totalMinutes,
      staleDays: this.staleDays(state),
    };
  }

  private staleDays(state: LibraryStateV1): number {
    const raw = state.settings.find((setting) => setting.key === REVIEW_STALE_DAYS_SETTING)?.value;
    if (raw === undefined || !/^\d+$/.test(raw)) return DEFAULT_STALE_DAYS;
    const days = Number(raw);
    return Number.isSafeInteger(days) && days >= 1 && days <= 365 ? days : DEFAULT_STALE_DAYS;
  }

  async setStaleDays(days: number): Promise<number> {
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw CoreError.invalid("stale threshold must be within 1..365 days");
    }
    await this.putSetting({ key: REVIEW_STALE_DAYS_SETTING, value: String(days) });
    return days;
  }

  private applyTodayOrder(
    draft: LibraryStateV1,
    slots: TodaySlot[],
    now: number,
  ): void {
    if (slots.length < 1 || slots.length > MAX_TODAY_ORDER) {
      throw CoreError.invalid("today order size is outside 1..5000");
    }
    const existing = new Map(
      draft.todayOverrides.map((override) => [override.contentId, override]),
    );
    const slotIds = new Set(slots.map((slot) => slot.item.id));
    draft.todayOverrides = draft.todayOverrides.filter((override) =>
      slotIds.has(override.contentId),
    );
    slots.forEach((slot, index) => {
      const hiddenAtMs = slot.hidden
        ? (existing.get(slot.item.id)?.hiddenAtMs ?? now)
        : null;
      const prior = existing.get(slot.item.id);
      if (prior === undefined) {
        draft.todayOverrides.push({
          contentId: slot.item.id,
          position: index,
          hiddenAtMs,
          updatedAtMs: now,
        });
      } else {
        prior.position = index;
        prior.hiddenAtMs = hiddenAtMs;
        prior.updatedAtMs = now;
      }
    });
  }

  async todaySnapshot(): Promise<TodaySnapshot> {
    this.requireStore();
    return this.buildTodaySnapshot(this.state());
  }

  async moveTodayItem(
    itemId: string,
    delta: -1 | 1,
  ): Promise<TodaySnapshot> {
    this.requireStore();
    parseContentId(itemId);
    if (delta !== -1 && delta !== 1) {
      throw CoreError.invalid("today move delta must be -1 or 1");
    }
    return this.enqueue(async () => {
      const slots = this.todaySlots(this.state());
      const index = slots.findIndex(
        (slot) => slot.item.id === itemId && !slot.hidden,
      );
      if (index === -1) return this.buildTodaySnapshot(this.state(), slots);
      let target: number | undefined;
      for (let i = index + delta; i >= 0 && i < slots.length; i += delta) {
        if (!slots[i].hidden) {
          target = i;
          break;
        }
      }
      if (target === undefined) {
        return this.buildTodaySnapshot(this.state(), slots);
      }
      const moved = slots[index];
      slots[index] = slots[target];
      slots[target] = moved;
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        this.applyTodayOrder(draft, slots, now);
      });
      return this.buildTodaySnapshot(this.state());
    });
  }

  async hideTodayItem(itemId: string): Promise<TodaySnapshot> {
    this.requireStore();
    parseContentId(itemId);
    return this.enqueue(async () => {
      const slots = this.todaySlots(this.state());
      const slot = slots.find((candidate) => candidate.item.id === itemId);
      if (slot === undefined) {
        throw CoreError.notFound(`today item ${itemId}`);
      }
      if (slot.hidden) return this.buildTodaySnapshot(this.state(), slots);
      slot.hidden = true;
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        this.applyTodayOrder(draft, slots, now);
      });
      return this.buildTodaySnapshot(this.state());
    });
  }

  async dismissRecommendation(recommendationId: string): Promise<TodaySnapshot> {
    this.requireStore();
    if (!recommendationId.startsWith("rc_")) {
      throw CoreError.invalid("recommendation id is malformed");
    }
    return this.enqueue(async () => {
      const existing = (this.state().readingRecommendations ?? []).find(
        (recommendation) => recommendation.id === recommendationId,
      );
      if (existing === undefined) {
        throw CoreError.notFound(`recommendation ${recommendationId}`);
      }
      if (existing.status === "dismissed") return this.buildTodaySnapshot(this.state());
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        const recommendation = (draft.readingRecommendations ?? []).find(
          (candidate) => candidate.id === recommendationId,
        );
        if (recommendation === undefined) {
          throw CoreError.notFound(`recommendation ${recommendationId}`);
        }
        recommendation.status = "dismissed";
        recommendation.dismissedAtMs = now;
      });
      return this.buildTodaySnapshot(this.state());
    });
  }

  async unhideTodayItem(itemId: string): Promise<TodaySnapshot> {
    this.requireStore();
    parseContentId(itemId);
    return this.enqueue(async () => {
      if (
        !this.state().todayOverrides.some(
          (override) => override.contentId === itemId,
        )
      ) {
        throw CoreError.notFound(`today override ${itemId}`);
      }
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        const override = draft.todayOverrides.find(
          (candidate) => candidate.contentId === itemId,
        );
        if (override === undefined) {
          throw CoreError.notFound(`today override ${itemId}`);
        }
        override.hiddenAtMs = null;
        override.updatedAtMs = now;
      });
      return this.buildTodaySnapshot(this.state());
    });
  }

  async timelineSnapshot(
    mode: "acquisition" | "completion",
    weeks?: number,
    cursor?: string,
  ): Promise<TimelineSnapshot> {
    this.requireStore();
    if (mode !== "acquisition" && mode !== "completion") {
      throw CoreError.invalid("timeline mode must be acquisition or completion");
    }
    let requested = weeks ?? 0;
    if (requested === 0) requested = 8;
    if (
      !Number.isInteger(requested) ||
      requested < 1 ||
      requested > MAX_TIMELINE_WEEKS
    ) {
      throw CoreError.invalid("timeline weeks must be within 1..26");
    }
    const state = this.state();
    const now = this.clock();
    const currentWeekStart = weekStartMs(now);
    const fromMs = currentWeekStart - 7 * (requested - 1) * DAY_MS;
    const toMs = currentWeekStart + WEEK_MS;
    const snapshot: TimelineSnapshot = {
      mode,
      fromMs,
      toMs,
      weeks: Array.from({ length: requested }, (_unused, index) => ({
        startMs: fromMs + index * WEEK_MS,
        saved: 0,
        remaining: 0,
        days: [],
      })),
      history: [],
      nextCursor: null,
    };
    if (mode === "acquisition") {
      const rows = state.items
        .filter(
          (item) => item.acquiredAtMs >= fromMs && item.acquiredAtMs < toMs,
        )
        .sort(
          (a, b) =>
            a.acquiredAtMs - b.acquiredAtMs ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        )
        .slice(0, MAX_TIMELINE_ACQUISITION_ROWS);
      const grouped = new Map<number, Map<number, TimelineSnapshot["weeks"][number]["days"][number]>>();
      for (const item of rows) {
        const dayMs = dayStartMs(item.acquiredAtMs);
        const weekMs = weekStartMs(dayMs);
        let weekDays = grouped.get(weekMs);
        if (weekDays === undefined) {
          weekDays = new Map();
          grouped.set(weekMs, weekDays);
        }
        let day = weekDays.get(dayMs);
        if (day === undefined) {
          day = { dayMs, saved: 0, remaining: 0, entries: [] };
          weekDays.set(dayMs, day);
        }
        day.saved += 1;
        if (item.readingState !== "finished" && item.archivedAtMs === null) {
          day.remaining += 1;
        }
        day.entries.push(this.itemSummary(state, item));
      }
      for (const week of snapshot.weeks) {
        const days = grouped.get(week.startMs);
        if (days === undefined) continue;
        for (const day of [...days.values()].sort((a, b) => a.dayMs - b.dayMs)) {
          week.saved += day.saved;
          week.remaining += day.remaining;
          week.days.push(day);
        }
      }
      return snapshot;
    }
    const cursorText = cursor ?? "";
    let cursorAt: number | undefined;
    let cursorId = "";
    if (cursorText !== "") {
      const separator = cursorText.indexOf(":");
      if (separator === -1) {
        throw CoreError.invalid("invalid timeline cursor");
      }
      const atText = cursorText.slice(0, separator);
      if (!/^-?\d+$/.test(atText)) {
        throw CoreError.invalid("invalid timeline cursor time");
      }
      cursorAt = Number(atText);
      cursorId = cursorText.slice(separator + 1);
    }
    const rows = state.readingEvents
      .filter(
        (event) =>
          event.kind === "finish" &&
          event.atMs >= fromMs &&
          event.atMs < toMs &&
          (cursorAt === undefined ||
            event.atMs < cursorAt ||
            (event.atMs === cursorAt && event.id < cursorId)),
      )
      .sort(
        (a, b) =>
          b.atMs - a.atMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(0, TIMELINE_PAGE_SIZE + 1);
    for (const row of rows) {
      if (snapshot.history.length === TIMELINE_PAGE_SIZE) break;
      const item = this.findItem(state, row.contentId);
      snapshot.history.push({
        item: this.itemSummary(state, item),
        completion: row.completionKind,
        atMs: row.atMs,
      });
    }
    if (rows.length > TIMELINE_PAGE_SIZE) {
      const lastReturned = rows[TIMELINE_PAGE_SIZE - 1];
      snapshot.nextCursor = `${lastReturned.atMs}:${lastReturned.id}`;
    }
    return snapshot;
  }

  async insightsSnapshot(): Promise<InsightsSnapshot> {
    this.requireStore();
    const state = this.state();
    const now = this.clock();
    const fromMs = weekStartMs(now) - 11 * WEEK_MS;
    const toMs = fromMs + 12 * WEEK_MS;
    const weeks = Array.from({ length: 12 }, (_unused, index) => ({
      startMs: fromMs + index * WEEK_MS,
      saved: 0,
      read: 0,
      skimmed: 0,
    }));
    for (const item of state.items) {
      if (item.acquiredAtMs < fromMs || item.acquiredAtMs >= toMs) continue;
      const index = Math.floor((item.acquiredAtMs - fromMs) / WEEK_MS);
      if (index >= 0 && index < 12) weeks[index].saved += 1;
    }
    for (const event of state.readingEvents) {
      if (event.kind !== "finish" || event.atMs < fromMs || event.atMs >= toMs) {
        continue;
      }
      const index = Math.floor((event.atMs - fromMs) / WEEK_MS);
      if (index < 0 || index >= 12) continue;
      if (event.completionKind === "read") weeks[index].read += 1;
      else if (event.completionKind === "skimmed") weeks[index].skimmed += 1;
    }
    const thresholds = [DAY_MS, 7 * DAY_MS, 30 * DAY_MS, 90 * DAY_MS];
    const ages = [0, 0, 0, 0, 0];
    for (const item of state.items) {
      if (item.readingState === "finished" || item.archivedAtMs !== null) {
        continue;
      }
      const age = now - item.acquiredAtMs;
      const bucket = thresholds.findIndex((threshold) => age < threshold);
      ages[bucket === -1 ? 4 : bucket] += 1;
    }
    return { nowMs: now, weeks, ages };
  }

  async saveNote(input: SaveNoteInput): Promise<Note> {
    this.requireStore();
    if (input.title.trim() === "" && input.markdown.trim() === "") {
      throw CoreError.invalid("note has no title or markdown");
    }
    parseContentId(input.contentId);
    const editingId = input.noteId ?? null;
    if (editingId !== null) parseNoteId(editingId);
    return this.enqueue(async () => {
      const now = this.clock();
      let saved: Note | null = null;
      await this.requireStore().transact((draft) => {
        if (editingId !== null) {
          const expected = input.expectedRevision;
          if (expected === null || expected === undefined) {
            throw CoreError.invalid(
              "editing a note requires its expected revision",
            );
          }
          if (!Number.isInteger(expected)) {
            throw CoreError.invalid("expected revision must be an integer");
          }
          const current = draft.notes.find((note) => note.id === editingId);
          if (current === undefined) {
            throw CoreError.notFound(`note ${editingId}`);
          }
          if (current.revision !== expected) {
            throw CoreError.conflict(
              `note revision conflict: expected ${expected}, current ${current.revision}`,
            );
          }
          if (current.contentId !== input.contentId) {
            throw CoreError.conflict(
              "note edit cannot move it to another content item",
            );
          }
          current.title = input.title;
          current.markdown = input.markdown;
          current.revision = expected + 1;
          current.updatedAtMs = now;
          draft.noteRevisions.push({
            noteId: editingId,
            revision: expected + 1,
            parentRevision: expected,
            title: input.title,
            markdown: input.markdown,
            origin: "human",
            taskId: "",
            createdAtMs: now,
          });
          saved = { ...current };
          return;
        }
        if (
          input.expectedRevision !== null &&
          input.expectedRevision !== undefined
        ) {
          throw CoreError.invalid(
            "a new note cannot have an expected revision",
          );
        }
        if (!draft.items.some((item) => item.id === input.contentId)) {
          throw CoreError.notFound("note content item was not found");
        }
        const record: Note = {
          id: newNoteId(),
          resourceId: newResourceId(),
          contentId: input.contentId,
          title: input.title,
          markdown: input.markdown,
          revision: 1,
          createdAtMs: now,
          updatedAtMs: now,
        };
        draft.notes.push(record);
        draft.noteRevisions.push({
          noteId: record.id,
          revision: 1,
          parentRevision: 0,
          title: input.title,
          markdown: input.markdown,
          origin: "human",
          taskId: "",
          createdAtMs: now,
        });
        saved = { ...record };
      });
      if (saved === null) {
        throw CoreError.store("saveNote transaction produced no note");
      }
      return saved;
    });
  }

  async notesSnapshot(contentId: string): Promise<NotesSnapshot> {
    this.requireStore();
    parseContentId(contentId);
    const state = this.state();
    const noteRows = state.notes
      .filter((note) => note.contentId === contentId)
      .sort(
        (a, b) =>
          b.updatedAtMs - a.updatedAtMs ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(0, MAX_NOTES + 1);
    const noteById = new Map(state.notes.map((note) => [note.id, note]));
    const linkRows = state.noteLinks
      .filter((link) => noteById.get(link.noteId)?.contentId === contentId)
      .sort(
        (a, b) =>
          (a.noteId < b.noteId ? -1 : a.noteId > b.noteId ? 1 : 0) ||
          (a.resourceId < b.resourceId ? -1 : a.resourceId > b.resourceId ? 1 : 0),
      )
      .slice(0, MAX_NOTE_LINKS + 1);
    return {
      notes: noteRows.slice(0, MAX_NOTES).map((note) => ({ ...note })),
      links: linkRows.slice(0, MAX_NOTE_LINKS).map((link) =>
        link.blockId === "" && link.versionId === ""
          ? { ...link, kind: "content", contentId: link.resourceId }
          : { ...link },
      ),
      hasMoreNotes: noteRows.length > MAX_NOTES,
      hasMoreLinks: linkRows.length > MAX_NOTE_LINKS,
    };
  }

  async notesOverview(): Promise<NotesOverview> {
    this.requireStore();
    const state = this.state();
    const itemById = new Map(state.items.map((item) => [item.id, item]));
    const noteRows = [...state.notes]
      .sort(
        (a, b) =>
          b.updatedAtMs - a.updatedAtMs ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(0, MAX_NOTES + 1);
    return {
      notes: noteRows.slice(0, MAX_NOTES).map((note) => {
        const item = itemById.get(note.contentId);
        return {
          ...note,
          contentTitle: item?.title ?? "Unavailable item",
          sourceUrl: item?.canonicalUrl ?? "",
        };
      }),
      hasMore: noteRows.length > MAX_NOTES,
    };
  }

  async linkNoteToPassage(input: LinkNoteInput): Promise<NotesSnapshot> {
    this.requireStore();
    parseNoteId(input.noteId);
    parseContentId(input.itemId);
    return this.enqueue(async () => {
      const state = this.state();
      const note = state.notes.find((candidate) => candidate.id === input.noteId);
      if (note === undefined) {
        throw CoreError.notFound(`note ${input.noteId}`);
      }
      const passage = state.passages.find(
        (candidate) =>
          candidate.contentId === input.itemId &&
          candidate.versionId === input.versionId &&
          candidate.blockId === input.blockId &&
          candidate.startRune === input.startRune &&
          candidate.endRune === input.endRune,
      );
      if (passage === undefined) {
        throw CoreError.notFound("the selected passage was not found");
      }
      const alreadyLinked = state.noteLinks.some(
        (link) =>
          link.noteId === input.noteId &&
          link.resourceId === passage.resourceId,
      );
      if (!alreadyLinked) {
        const now = this.clock();
        const link: NoteLinkRecord = {
          noteId: input.noteId,
          resourceId: passage.resourceId,
          kind: passage.kind ?? "passage",
          contentId: passage.contentId,
          versionId: passage.versionId,
          blockId: passage.blockId,
          quote: passage.quote,
          startRune: passage.startRune,
          endRune: passage.endRune,
          page: passage.page,
          createdAtMs: now,
        };
        await this.requireStore().transact((draft) => {
          if (
            draft.noteLinks.some(
              (candidate) =>
                candidate.noteId === link.noteId &&
                candidate.resourceId === link.resourceId,
            )
          ) {
            return;
          }
          draft.noteLinks.push(link);
        });
      }
      return this.notesSnapshot(note.contentId);
    });
  }

  private findTagRecord(state: LibraryStateV1, tagId: string): TagRecord {
    const tag = state.tags.find((candidate) => candidate.id === tagId);
    if (!tag) throw CoreError.notFound(`tag ${tagId}`);
    return tag;
  }

  private activeTagByName(
    state: LibraryStateV1,
    name: string,
  ): TagRecord | undefined {
    return state.tags.find(
      (tag) => tag.name === name && tag.mergedInto === "",
    );
  }

  private tagByNameOrAlias(
    state: LibraryStateV1,
    name: string,
  ): TagRecord | undefined {
    const active = this.activeTagByName(state, name);
    if (active) return active;
    const alias = state.tagAliases.find((row) => row.name === name);
    if (!alias) return undefined;
    const owner = state.tags.find((tag) => tag.id === alias.tagId);
    return owner && owner.mergedInto === "" ? owner : undefined;
  }

  private tagByNameIncludingMerged(
    state: LibraryStateV1,
    name: string,
  ): TagRecord | undefined {
    const direct = state.tags.find((tag) => tag.name === name);
    if (direct) return direct;
    return this.tagByNameOrAlias(state, name);
  }

  private tagNameOwnerId(
    state: LibraryStateV1,
    name: string,
  ): string | undefined {
    const active = this.activeTagByName(state, name);
    if (active) return active.id;
    return state.tagAliases.find((row) => row.name === name)?.tagId;
  }

  private knownResourceIds(state: LibraryStateV1): Set<string> {
    const ids = new Set<string>();
    for (const item of state.items) ids.add(item.id);
    for (const passage of state.passages) ids.add(passage.resourceId);
    for (const citation of state.agentCitations) ids.add(citation.resourceId);
    for (const note of state.notes) ids.add(note.resourceId);
    return ids;
  }

  private pushTagAudit(
    draft: LibraryStateV1,
    fields: {
      tagId: string;
      mergeId?: string;
      action: TagAuditAction;
      origin: TagOrigin;
      before: string;
      after: string;
      createdAtMs: number;
    },
  ): void {
    draft.tagAuditRows.push({
      id: newTagAuditId(),
      tagId: fields.tagId,
      mergeId: fields.mergeId ?? "",
      action: fields.action,
      origin: fields.origin,
      before: fields.before,
      after: fields.after,
      createdAtMs: fields.createdAtMs,
    });
  }

  private applyCreateTagToDraft(
    draft: LibraryStateV1,
    name: string,
    origin: TagOrigin,
    now: number,
    taskId?: string,
  ): CreateTagOutcome {
    const existing = this.tagByNameOrAlias(draft, name);
    if (existing) return { tag: { ...existing }, created: false };
    const tag: TagRecord = {
      id: newTagId(),
      name,
      origin,
      ...(taskId ? { taskId } : {}),
      createdAtMs: now,
      mergedInto: "",
      mergedAtMs: null,
    };
    draft.tags.push(tag);
    this.pushTagAudit(draft, {
      tagId: tag.id,
      action: "create",
      origin,
      before: "",
      after: name,
      createdAtMs: now,
    });
    return { tag: { ...tag }, created: true };
  }

  private applyAssignTagToDraft(
    draft: LibraryStateV1,
    input: {
      tagId: string;
      resourceId: string;
      origin: TagOrigin;
      reason: string;
      taskId: string;
    },
    now: number,
  ): AssignTagOutcome {
    const tag = this.findTagRecord(draft, input.tagId);
    if (tag.mergedInto !== "") {
      throw CoreError.conflict(
        `tag ${tag.id} was merged into ${tag.mergedInto}`,
      );
    }
    if (!this.knownResourceIds(draft).has(input.resourceId)) {
      throw CoreError.notFound(`resource ${input.resourceId}`);
    }
    const existing = draft.tagAssignments.find(
      (row) => row.tagId === tag.id && row.resourceId === input.resourceId,
    );
    if (existing) return { assignment: { ...existing }, created: false };
    const assignment: TagAssignment = {
      id: newTagAssignmentId(),
      tagId: tag.id,
      resourceId: input.resourceId,
      origin: input.origin,
      reason: input.reason,
      taskId: input.taskId,
      mergeId: "",
      mergeRole: "",
      createdAtMs: now,
    };
    draft.tagAssignments.push(assignment);
    this.pushTagAudit(draft, {
      tagId: assignment.tagId,
      action: "assign",
      origin: assignment.origin,
      before: "",
      after: assignment.resourceId,
      createdAtMs: now,
    });
    return { assignment: { ...assignment }, created: true };
  }

  private supersedeReferencedMerges(
    draft: LibraryStateV1,
    sourceTagId: string,
    sourceAssignments: TagAssignment[],
    mergeId: string,
    now: number,
  ): void {
    const referenced = new Set<string>();
    for (const row of sourceAssignments) {
      if (row.mergeId !== "") referenced.add(row.mergeId);
    }
    for (const alias of draft.tagAliases) {
      if (alias.tagId === sourceTagId && alias.mergeId !== "") {
        referenced.add(alias.mergeId);
      }
    }
    for (const row of draft.tagMerges) {
      if (
        row.id !== mergeId &&
        row.undoneAtMs === null &&
        row.supersededAtMs === null &&
        referenced.has(row.id)
      ) {
        row.supersededAtMs = now;
      }
    }
  }

  private applyTagMergeToDraft(
    draft: LibraryStateV1,
    input: {
      sourceTagId: string;
      targetTagId: string;
      origin: TagOrigin;
      taskId?: string;
      requestedSourceName?: string;
      requestedTargetName?: string;
    },
    now: number,
    mergeId: string,
  ): MergeTagsOutcome {
    const source = this.findTagRecord(draft, input.sourceTagId);
    const target = this.findTagRecord(draft, input.targetTagId);
    if (source.mergedInto === target.id) {
      const prior = [...draft.tagMerges]
        .filter(
          (row) =>
            row.sourceTagId === source.id &&
            row.targetTagId === target.id &&
            row.undoneAtMs === null,
        )
        .sort(
          (a, b) =>
            b.createdAtMs - a.createdAtMs ||
            (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
        )[0];
      if (prior) return { merge: { ...prior }, changed: false };
      throw CoreError.conflict(
        `tag ${source.id} is already merged into ${target.id}`,
      );
    }
    if (source.mergedInto !== "") {
      throw CoreError.conflict(
        `tag ${source.id} was merged into ${source.mergedInto}`,
      );
    }
    if (target.mergedInto !== "") {
      throw CoreError.conflict(
        `tag ${target.id} was merged into ${target.mergedInto}`,
      );
    }
    if (source.name === target.name) {
      throw CoreError.conflict(
        `tags ${source.id} and ${target.id} share a canonical name`,
      );
    }
    const sourceAssignments = draft.tagAssignments.filter(
      (row) => row.tagId === source.id,
    );
    const targetAssignments = draft.tagAssignments.filter(
      (row) => row.tagId === target.id,
    );
    if (
      sourceAssignments.length > MAX_MERGE_ASSIGNMENTS ||
      targetAssignments.length > MAX_MERGE_ASSIGNMENTS
    ) {
      throw CoreError.conflict(
        `tag merge ${mergeId} exceeds ${MAX_MERGE_ASSIGNMENTS} assignments`,
      );
    }
    const targetResourceIds = new Set(
      targetAssignments.map((row) => row.resourceId),
    );
    const movedCount = sourceAssignments.filter(
      (row) => !targetResourceIds.has(row.resourceId),
    ).length;
    const duplicateCount = sourceAssignments.length - movedCount;

    this.supersedeReferencedMerges(
      draft,
      source.id,
      sourceAssignments,
      mergeId,
      now,
    );

    if (!draft.tagAliases.some((alias) => alias.name === source.name)) {
      draft.tagAliases.push({
        name: source.name,
        tagId: target.id,
        origin: input.origin,
        mergeId,
        originTagId: "",
        createdAtMs: now,
      });
    }
    for (const alias of draft.tagAliases) {
      if (alias.tagId === source.id) {
        alias.tagId = target.id;
        alias.mergeId = mergeId;
        alias.originTagId = source.id;
      }
    }
    for (const row of draft.tagAssignments) {
      if (row.tagId === source.id && targetResourceIds.has(row.resourceId)) {
        row.mergeId = mergeId;
        row.mergeRole = "duplicate";
      }
    }
    for (const row of draft.tagAssignments) {
      if (row.tagId === source.id && row.mergeRole !== "duplicate") {
        row.tagId = target.id;
        row.mergeId = mergeId;
        row.mergeRole = "moved";
      }
    }
    source.mergedInto = target.id;
    source.mergedAtMs = now;
    const merge: TagMerge = {
      id: mergeId,
      sourceTagId: source.id,
      targetTagId: target.id,
      sourceName: source.name,
      targetName: target.name,
      ...(input.requestedSourceName && input.requestedSourceName !== source.name
        ? { requestedSourceName: input.requestedSourceName }
        : {}),
      ...(input.requestedTargetName && input.requestedTargetName !== target.name
        ? { requestedTargetName: input.requestedTargetName }
        : {}),
      origin: input.origin,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      moved: movedCount,
      duplicate: duplicateCount,
      createdAtMs: now,
      undoneAtMs: null,
      supersededAtMs: null,
    };
    draft.tagMerges.push(merge);
    for (const proposal of draft.tagDeleteProposals ?? []) {
      if (
        proposal.resolvedAtMs === null &&
        (proposal.tagId === source.id || proposal.tagId === target.id)
      ) {
        proposal.resolvedAtMs = now;
      }
    }
    this.pushTagAudit(draft, {
      tagId: source.id,
      mergeId,
      action: "merge",
      origin: input.origin,
      before: source.name,
      after: target.name,
      createdAtMs: now,
    });
    return { merge: { ...merge }, changed: true };
  }

  private applyDeleteTagToDraft(
    draft: LibraryStateV1,
    tagId: string,
    auditOrigin: TagOrigin,
    now: number,
  ): Tag {
    const tag = this.findTagRecord(draft, tagId);
    if (tag.mergedInto !== "") {
      throw CoreError.conflict(
        `tag ${tag.id} was merged into ${tag.mergedInto}`,
      );
    }
    const mergedSources = draft.tags.filter(
      (candidate) => candidate.mergedInto === tag.id,
    ).length;
    if (mergedSources > 0) {
      throw CoreError.conflict(
        `tag ${tag.id} is the target of ${mergedSources} merge(s)`,
      );
    }
    const assignments = draft.tagAssignments.filter(
      (row) => row.tagId === tag.id,
    ).length;
    const before = `${tag.name} assignments=${assignments}`;
    for (const proposal of draft.tagDeleteProposals ?? []) {
      if (proposal.resolvedAtMs === null && proposal.tagId === tag.id) {
        proposal.resolvedAtMs = now;
      }
    }
    draft.tagAssignments = draft.tagAssignments.filter(
      (row) => row.tagId !== tag.id,
    );
    draft.tagAliases = draft.tagAliases.filter(
      (alias) => alias.tagId !== tag.id,
    );
    draft.tags = draft.tags.filter((candidate) => candidate.id !== tag.id);
    this.pushTagAudit(draft, {
      tagId: tag.id,
      action: "delete",
      origin: auditOrigin,
      before,
      after: "",
      createdAtMs: now,
    });
    return { ...tag };
  }

  async createTag(input: CreateTagInput): Promise<CreateTagOutcome> {
    this.requireStore();
    const origin = resolveTagOrigin(input.origin);
    const name = normalizeTagName(input.name);
    return this.enqueue(async () => {
      const existing = this.tagByNameOrAlias(this.state(), name);
      if (existing) return { tag: { ...existing }, created: false };
      const now = this.clock();
      let outcome: CreateTagOutcome | null = null;
      await this.requireStore().transact((draft) => {
        outcome = this.applyCreateTagToDraft(draft, name, origin, now);
      });
      if (!outcome) throw CoreError.store("createTag transaction produced no tag");
      return outcome;
    });
  }

  async renameTag(input: RenameTagInput): Promise<Tag> {
    this.requireStore();
    parseTagId(input.tagId);
    const origin = resolveTagOrigin(input.origin);
    return this.enqueue(async () => {
      const current = this.findTagRecord(this.state(), input.tagId);
      if (current.mergedInto !== "") {
        throw CoreError.conflict(
          `tag ${current.id} was merged into ${current.mergedInto}`,
        );
      }
      const name = normalizeTagName(input.name);
      if (name === current.name) return { ...current };
      const owner = this.tagNameOwnerId(this.state(), name);
      if (owner !== undefined && owner !== current.id) {
        throw CoreError.conflict(
          `tag name ${name} is already used by ${owner}`,
        );
      }
      const now = this.clock();
      let renamed: Tag | null = null;
      await this.requireStore().transact((draft) => {
        const tag = this.findTagRecord(draft, input.tagId);
        if (tag.mergedInto !== "") {
          throw CoreError.conflict(
            `tag ${tag.id} was merged into ${tag.mergedInto}`,
          );
        }
        if (name === tag.name) {
          renamed = { ...tag };
          return;
        }
        const racedOwner = this.tagNameOwnerId(draft, name);
        if (racedOwner !== undefined && racedOwner !== tag.id) {
          throw CoreError.conflict(
            `tag name ${name} is already used by ${racedOwner}`,
          );
        }
        if (racedOwner === tag.id) {
          draft.tagAliases = draft.tagAliases.filter(
            (alias) => !(alias.name === name && alias.tagId === tag.id),
          );
        }
        const before = tag.name;
        if (!draft.tagAliases.some((alias) => alias.name === before)) {
          draft.tagAliases.push({
            name: before,
            tagId: tag.id,
            origin,
            mergeId: "",
            originTagId: "",
            createdAtMs: now,
          });
        }
        tag.name = name;
        this.pushTagAudit(draft, {
          tagId: tag.id,
          action: "rename",
          origin,
          before,
          after: name,
          createdAtMs: now,
        });
        renamed = { ...tag };
      });
      if (!renamed) throw CoreError.store("renameTag transaction produced no tag");
      return renamed;
    });
  }

  async assignTag(input: AssignTagInput): Promise<AssignTagOutcome> {
    this.requireStore();
    parseTagId(input.tagId);
    const origin = resolveTagOrigin(input.origin);
    if (typeof input.resourceId !== "string" || input.resourceId === "") {
      throw CoreError.invalid("tag assignment has no resource");
    }
    const reason = input.reason ?? "";
    const taskId = input.taskId ?? "";
    if (typeof reason !== "string" || typeof taskId !== "string") {
      throw CoreError.invalid("tag assignment reason and taskId must be strings");
    }
    return this.enqueue(async () => {
      const state = this.state();
      const tag = this.findTagRecord(state, input.tagId);
      if (tag.mergedInto !== "") {
        throw CoreError.conflict(
          `tag ${tag.id} was merged into ${tag.mergedInto}`,
        );
      }
      if (!this.knownResourceIds(state).has(input.resourceId)) {
        throw CoreError.notFound(`resource ${input.resourceId}`);
      }
      const existing = state.tagAssignments.find(
        (row) => row.tagId === tag.id && row.resourceId === input.resourceId,
      );
      if (existing) {
        return { assignment: { ...existing }, created: false };
      }
      const now = this.clock();
      let outcome: AssignTagOutcome | null = null;
      await this.requireStore().transact((draft) => {
        outcome = this.applyAssignTagToDraft(
          draft,
          {
            tagId: input.tagId,
            resourceId: input.resourceId,
            origin,
            reason,
            taskId,
          },
          now,
        );
      });
      if (!outcome) {
        throw CoreError.store("assignTag transaction produced no assignment");
      }
      return outcome;
    });
  }

  async unassignTag(input: UnassignTagInput): Promise<void> {
    this.requireStore();
    parseTagAssignmentId(input.assignmentId);
    const origin = resolveTagOrigin(input.origin);
    return this.enqueue(async () => {
      if (
        !this.state().tagAssignments.some(
          (row) => row.id === input.assignmentId,
        )
      ) {
        throw CoreError.notFound(`tag assignment ${input.assignmentId}`);
      }
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        const index = draft.tagAssignments.findIndex(
          (row) => row.id === input.assignmentId,
        );
        if (index === -1) {
          throw CoreError.notFound(`tag assignment ${input.assignmentId}`);
        }
        const [removed] = draft.tagAssignments.splice(index, 1);
        this.pushTagAudit(draft, {
          tagId: removed.tagId,
          action: "unassign",
          origin,
          before: removed.resourceId,
          after: "",
          createdAtMs: now,
        });
      });
    });
  }

  async mergeTags(input: MergeTagsInput): Promise<MergeTagsOutcome> {
    this.requireStore();
    parseTagId(input.sourceTagId);
    parseTagId(input.targetTagId);
    const origin = resolveTagOrigin(input.origin);
    if (input.sourceTagId === input.targetTagId) {
      throw CoreError.invalid(
        `cannot merge tag ${input.sourceTagId} into itself`,
      );
    }
    return this.enqueue(async () => {
      const currentState = this.state();
      const currentSource = this.findTagRecord(
        currentState,
        input.sourceTagId,
      );
      const currentTarget = this.findTagRecord(
        currentState,
        input.targetTagId,
      );
      if (currentSource.mergedInto === currentTarget.id) {
        const prior = [...currentState.tagMerges]
          .filter(
            (row) =>
              row.sourceTagId === currentSource.id &&
              row.targetTagId === currentTarget.id &&
              row.undoneAtMs === null,
          )
          .sort(
            (a, b) =>
              b.createdAtMs - a.createdAtMs ||
              (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
          )[0];
        if (prior) return { merge: { ...prior }, changed: false };
        throw CoreError.conflict(
          `tag ${currentSource.id} is already merged into ${currentTarget.id}`,
        );
      }
      const now = this.clock();
      const mergeId = newTagMergeId();
      let outcome: MergeTagsOutcome | null = null;
      await this.requireStore().transact((draft) => {
        outcome = this.applyTagMergeToDraft(
          draft,
          {
            sourceTagId: input.sourceTagId,
            targetTagId: input.targetTagId,
            origin,
          },
          now,
          mergeId,
        );
      });
      if (!outcome) {
        throw CoreError.store("mergeTags transaction produced no merge");
      }
      return outcome;
    });
  }

  async undoTagMerge(input: UndoTagMergeInput): Promise<TagMerge> {
    this.requireStore();
    parseTagMergeId(input.mergeId);
    return this.enqueue(async () => {
      const now = this.clock();
      let undone: TagMerge | null = null;
      await this.requireStore().transact((draft) => {
        const merge = draft.tagMerges.find((row) => row.id === input.mergeId);
        if (!merge) throw CoreError.notFound(`tag merge ${input.mergeId}`);
        if (merge.undoneAtMs !== null) {
          throw CoreError.conflict(`merge ${merge.id} was already undone`);
        }
        if (merge.supersededAtMs !== null) {
          throw CoreError.conflict(
            `merge ${merge.id} was superseded by a later merge`,
          );
        }
        const source = draft.tags.find((tag) => tag.id === merge.sourceTagId);
        if (!source || source.mergedInto !== merge.targetTagId) {
          throw CoreError.conflict(
            `merge ${merge.id} source is not merged into its target`,
          );
        }
        for (const row of draft.tagAssignments) {
          if (
            row.mergeId === merge.id &&
            row.mergeRole === "moved" &&
            row.tagId === merge.targetTagId
          ) {
            row.tagId = merge.sourceTagId;
            row.mergeId = "";
            row.mergeRole = "";
          }
        }
        for (const row of draft.tagAssignments) {
          if (
            row.mergeId === merge.id &&
            row.mergeRole === "duplicate" &&
            row.tagId === merge.sourceTagId
          ) {
            row.mergeId = "";
            row.mergeRole = "";
          }
        }
        draft.tagAliases = draft.tagAliases.filter(
          (alias) => !(alias.mergeId === merge.id && alias.originTagId === ""),
        );
        for (const alias of draft.tagAliases) {
          if (alias.mergeId === merge.id && alias.originTagId === merge.sourceTagId) {
            alias.tagId = merge.sourceTagId;
            alias.mergeId = "";
            alias.originTagId = "";
          }
        }
        source.mergedInto = "";
        source.mergedAtMs = null;
        merge.undoneAtMs = now;
        this.pushTagAudit(draft, {
          tagId: merge.sourceTagId,
          mergeId: merge.id,
          action: "undo_merge",
          origin: merge.origin,
          before: merge.targetName,
          after: merge.sourceName,
          createdAtMs: now,
        });
        undone = { ...merge };
      });
      if (!undone) throw CoreError.store("undoTagMerge transaction produced no merge");
      return undone;
    });
  }

  async deleteTag(input: DeleteTagInput): Promise<void> {
    this.requireStore();
    parseTagId(input.tagId);
    const origin = resolveTagOrigin(input.origin);
    if (input.confirmed !== true) {
      throw new CoreError(
        "confirmation_required",
        `deleting tag ${input.tagId} requires confirmation`,
      );
    }
    return this.enqueue(async () => {
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        this.applyDeleteTagToDraft(draft, input.tagId, origin, now);
      });
    });
  }

  async listTags(input: ListTagsInput = {}): Promise<Tag[]> {
    this.requireStore();
    const includeMerged = input.includeMerged ?? false;
    if (typeof includeMerged !== "boolean") {
      throw CoreError.invalid("includeMerged must be a boolean");
    }
    return this.state()
      .tags.filter((tag) => includeMerged || tag.mergedInto === "")
      .sort(
        (a, b) =>
          (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )
      .slice(0, MAX_TAG_LIST_READS)
      .map((tag) => ({ ...tag }));
  }

  async getTag(tagId: string): Promise<Tag> {
    this.requireStore();
    parseTagId(tagId);
    return { ...this.findTagRecord(this.state(), tagId) };
  }

  async getTagByName(name: string): Promise<Tag | null> {
    this.requireStore();
    const tag = this.tagByNameOrAlias(this.state(), normalizeTagName(name));
    return tag ? { ...tag } : null;
  }

  async listTagAssignments(
    input: ListTagAssignmentsInput = {},
  ): Promise<TagAssignment[]> {
    this.requireStore();
    const tagId = input.tagId;
    const resourceId = input.resourceId;
    if (tagId !== undefined) parseTagId(tagId);
    if (resourceId !== undefined && (typeof resourceId !== "string" || resourceId === "")) {
      throw CoreError.invalid("tag assignment resource filter is empty");
    }
    const state = this.state();
    const activeTagIds = new Set(
      state.tags.filter((tag) => tag.mergedInto === "").map((tag) => tag.id),
    );
    return state.tagAssignments
      .filter((row) => activeTagIds.has(row.tagId))
      .filter((row) => tagId === undefined || row.tagId === tagId)
      .filter((row) => resourceId === undefined || row.resourceId === resourceId)
      .sort(
        (a, b) =>
          b.createdAtMs - a.createdAtMs ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(0, MAX_TAG_LIST_READS)
      .map((row) => ({ ...row }));
  }

  async listTagMerges(): Promise<TagMerge[]> {
    this.requireStore();
    return [...this.state().tagMerges]
      .sort(
        (a, b) =>
          b.createdAtMs - a.createdAtMs ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(0, MAX_TAG_LIST_READS)
      .map((row) => ({ ...row }));
  }

  async listTagAuditRows(): Promise<
    LibraryStateV1["tagAuditRows"][number][]
  > {
    this.requireStore();
    return [...this.state().tagAuditRows]
      .sort(
        (a, b) =>
          b.createdAtMs - a.createdAtMs ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(0, MAX_TAG_LIST_READS)
      .map((row) => ({ ...row }));
  }

  async listTagDeleteProposals(
    input: ListTagDeleteProposalsInput = {},
  ): Promise<TagDeleteProposalRecord[]> {
    this.requireStore();
    const openOnly = input?.openOnly ?? true;
    if (typeof openOnly !== "boolean") {
      throw CoreError.invalid("openOnly must be a boolean");
    }
    return [...(this.state().tagDeleteProposals ?? [])]
      .filter((row) => !openOnly || row.resolvedAtMs === null)
      .sort(
        (a, b) =>
          b.createdAtMs - a.createdAtMs ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(0, MAX_TAG_LIST_READS)
      .map((row) => ({ ...row }));
  }

  // Executes a stored proposal in one transaction. Deletes only the Tag layer,
  // resolves every open proposal for that Tag, and leaves item content unchanged.
  async confirmTagDeleteProposal(
    input: ConfirmTagDeleteProposalInput,
  ): Promise<Tag> {
    this.requireStore();
    parseTagDeleteProposalId(input.proposalId);
    return this.enqueue(async () => {
      const now = this.clock();
      let deleted: Tag | null = null;
      await this.requireStore().transact((draft) => {
        const proposals = draft.tagDeleteProposals ?? [];
        draft.tagDeleteProposals = proposals;
        const proposal = proposals.find((row) => row.id === input.proposalId);
        if (!proposal) {
          throw CoreError.notFound(`tag delete proposal ${input.proposalId}`);
        }
        if (proposal.resolvedAtMs !== null) {
          throw CoreError.conflict(
            `deletion proposal ${proposal.id} was already resolved`,
          );
        }
        deleted = this.applyDeleteTagToDraft(draft, proposal.tagId, "agent", now);
      });
      if (!deleted) {
        throw CoreError.store("confirmTagDeleteProposal transaction produced no tag");
      }
      return deleted;
    });
  }

  private findRelationRecord(
    state: LibraryStateV1,
    relationId: string,
  ): RelationRecord {
    const relation = state.relations.find((row) => row.id === relationId);
    if (!relation) throw CoreError.notFound(`relation ${relationId}`);
    return relation;
  }

  private relationDismissalForKey(
    state: LibraryStateV1,
    key: RelationKeyFields,
  ): RelationDismissal | undefined {
    const wanted = relationKeyOf(key);
    const dismissal = state.relationDismissals.find(
      (row) => relationKeyOf(row) === wanted,
    );
    return dismissal ? { ...dismissal } : undefined;
  }

  private checkRelationVersionOwnership(
    state: LibraryStateV1,
    versionId: string,
    endpointId: string,
    side: string,
  ): void {
    if (versionId === "") return;
    const version = this.findVersion(state, versionId);
    if (version.contentId !== endpointId) {
      throw CoreError.invalid(
        `relation ${side} version ${versionId} belongs to ${version.contentId}, not ${endpointId}`,
      );
    }
  }

  private async prepareRelationCitations(
    state: LibraryStateV1,
    input: {
      fromResourceId: string;
      toResourceId: string;
      evidence?: string;
      citations?: RelationCitationInput[];
    },
  ): Promise<{
    evidenceText: string;
    citations: Omit<RelationCitationRecord, "relationId">[];
  }> {
    if (input.citations === undefined) {
      if (input.evidence === undefined || input.evidence.trim() === "") {
        throw CoreError.invalid("relation evidence is empty");
      }
      return { evidenceText: input.evidence, citations: [] };
    }
    if (!Array.isArray(input.citations) || input.citations.length === 0) {
      throw CoreError.invalid("relation needs evidence citations");
    }
    const endpoints: Record<string, string> = {
      from: input.fromResourceId,
      to: input.toResourceId,
    };
    const counts: Record<string, number> = { from: 0, to: 0 };
    const prepared: Omit<RelationCitationRecord, "relationId">[] = [];
    const blobCache = new Map<string, string>();
    for (const raw of input.citations) {
      if (!raw || typeof raw !== "object") {
        throw CoreError.invalid("relation citation is not an object");
      }
      const side = raw.side as string;
      if (side !== "from" && side !== "to") {
        throw CoreError.invalid(`relation citation side ${side} is invalid`);
      }
      counts[side] += 1;
      if (counts[side] > MAX_RELATION_EVIDENCE_PER_SIDE) {
        throw CoreError.invalid(
          `relation ${side} citations exceed ${MAX_RELATION_EVIDENCE_PER_SIDE}`,
        );
      }
      if (typeof raw.versionId !== "string" || typeof raw.blockId !== "string") {
        throw CoreError.invalid("relation citation version and block must be strings");
      }
      parseVersionId(raw.versionId);
      parseBlockId(raw.blockId);
      const endpointId = endpoints[side];
      const version = this.findVersion(state, raw.versionId);
      if (version.contentId !== endpointId) {
        throw CoreError.invalid(
          `relation citation version ${raw.versionId} belongs to ${version.contentId}, not ${endpointId}`,
        );
      }
      if (version.state !== "succeeded") {
        throw CoreError.conflict(
          "relation citations require a finalized successful version",
        );
      }
      const block = state.blocks.find((candidate) => candidate.id === raw.blockId);
      if (!block) throw CoreError.notFound(`block ${raw.blockId}`);
      if (block.versionId !== raw.versionId || block.contentId !== endpointId) {
        throw CoreError.invalid(
          `relation citation block ${raw.blockId} does not belong to its version and endpoint`,
        );
      }
      const range = newRuneRange(raw.startRune, raw.endRune);
      if (range.start < block.startRune || range.end > block.endRune) {
        throw CoreError.invalid(
          `relation citation range ${range.start}..${range.end} is outside block ${block.startRune}..${block.endRune}`,
        );
      }
      const page = raw.page === undefined ? block.page : raw.page;
      if (page !== block.page) {
        throw CoreError.invalid(
          `relation citation page ${String(page)} does not match block page ${String(block.page)}`,
        );
      }
      if (typeof raw.quote !== "string" || raw.quote === "") {
        throw CoreError.invalid("relation citation quote is empty");
      }
      if (runeCount(raw.quote) !== range.end - range.start) {
        throw CoreError.invalid("relation citation quote does not match its range");
      }
      let normalized = blobCache.get(version.id);
      if (normalized === undefined) {
        normalized = await this.requireStore().blobText(version.normalizedHash);
        blobCache.set(version.id, normalized);
      }
      const slice = sliceRuneArray(runeArray(normalized), range.start, range.end);
      if (slice !== raw.quote) {
        throw CoreError.invalid(
          "relation citation quote does not match the normalized range",
        );
      }
      prepared.push({
        side: side as RelationCitationRecord["side"],
        ordinal: counts[side] - 1,
        versionId: raw.versionId,
        blockId: raw.blockId,
        quote: raw.quote,
        startRune: range.start,
        endRune: range.end,
        page,
      });
    }
    if (counts.from === 0 || counts.to === 0) {
      throw CoreError.invalid(
        "relation needs at least one evidence citation on each side",
      );
    }
    const firstFrom = prepared.find((row) => row.side === "from");
    const firstTo = prepared.find((row) => row.side === "to");
    if (!firstFrom || !firstTo) {
      throw CoreError.invalid(
        "relation needs at least one evidence citation on each side",
      );
    }
    const evidenceText =
      input.evidence !== undefined
        ? input.evidence
        : `From ${input.fromResourceId}: ${firstFrom.quote}\nTo ${input.toResourceId}: ${firstTo.quote}`;
    return { evidenceText, citations: prepared };
  }

  async suggestRelation(
    input: SuggestRelationInput,
  ): Promise<SuggestRelationOutcome> {
    this.requireStore();
    parseContentId(input.fromResourceId);
    parseContentId(input.toResourceId);
    if (input.fromResourceId === input.toResourceId) {
      throw CoreError.invalid(
        `relation connects ${input.fromResourceId} to itself`,
      );
    }
    if (typeof input.relationType !== "string" || !isRelationType(input.relationType)) {
      throw CoreError.invalid(`relation type ${String(input.relationType)} is invalid`);
    }
    if (typeof input.rationale !== "string" || input.rationale.trim() === "") {
      throw CoreError.invalid("relation rationale is empty");
    }
    const origin = resolveRelationOrigin(input.origin);
    const fromVersionId = input.fromVersionId ?? "";
    const toVersionId = input.toVersionId ?? "";
    if (typeof fromVersionId !== "string" || typeof toVersionId !== "string") {
      throw CoreError.invalid("relation version ids must be strings");
    }
    if (fromVersionId !== "") parseVersionId(fromVersionId);
    if (toVersionId !== "") parseVersionId(toVersionId);
    const taskId = input.taskId ?? "";
    if (typeof taskId !== "string") {
      throw CoreError.invalid("relation taskId must be a string");
    }
    if (input.evidence !== undefined && (typeof input.evidence !== "string" || input.evidence.trim() === "")) {
      throw CoreError.invalid("relation evidence is empty");
    }
    if (input.citations !== undefined && !Array.isArray(input.citations)) {
      throw CoreError.invalid("relation citations must be an array");
    }
    const relationType = input.relationType;
    const key: RelationKeyFields = {
      fromResourceId: input.fromResourceId,
      toResourceId: input.toResourceId,
      relationType,
      fromVersionId,
      toVersionId,
    };
    const wantedKey = relationKeyOf(key);
    return this.enqueue(async () => {
      const state = this.state();
      this.findItem(state, input.fromResourceId);
      this.findItem(state, input.toResourceId);
      this.checkRelationVersionOwnership(state, fromVersionId, input.fromResourceId, "from");
      this.checkRelationVersionOwnership(state, toVersionId, input.toResourceId, "to");
      const existing = state.relations.find(
        (row) => relationKeyOf(row) === wantedKey,
      );
      const dismissal = this.relationDismissalForKey(state, key);
      if (existing && existing.status !== "dismissed" && dismissal === undefined) {
        return { relation: { ...existing }, created: false };
      }
      if (dismissal !== undefined || (existing && existing.status === "dismissed")) {
        throw CoreError.conflict(
          "relation suggestion was dismissed for this version pair",
        );
      }
      const prepared = await this.prepareRelationCitations(state, {
        fromResourceId: input.fromResourceId,
        toResourceId: input.toResourceId,
        evidence: input.evidence,
        citations: input.citations,
      });
      const now = this.clock();
      let outcome: SuggestRelationOutcome | null = null;
      await this.requireStore().transact((draft) => {
        this.findItem(draft, input.fromResourceId);
        this.findItem(draft, input.toResourceId);
        this.checkRelationVersionOwnership(draft, fromVersionId, input.fromResourceId, "from");
        this.checkRelationVersionOwnership(draft, toVersionId, input.toResourceId, "to");
        const racedDismissal = this.relationDismissalForKey(draft, key);
        const raced = draft.relations.find(
          (row) => relationKeyOf(row) === wantedKey,
        );
        if (raced && raced.status !== "dismissed" && racedDismissal === undefined) {
          outcome = { relation: { ...raced }, created: false };
          return;
        }
        if (racedDismissal !== undefined || (raced && raced.status === "dismissed")) {
          throw CoreError.conflict(
            "relation suggestion was dismissed for this version pair",
          );
        }
        const relation: RelationRecord = {
          id: newRelationId(),
          ...key,
          rationale: input.rationale,
          evidence: prepared.evidenceText,
          origin,
          status: "suggested",
          taskId,
          createdAtMs: now,
          updatedAtMs: now,
        };
        draft.relations.push(relation);
        for (const citation of prepared.citations) {
          draft.relationCitations.push({ relationId: relation.id, ...citation });
        }
        outcome = { relation: { ...relation }, created: true };
      });
      if (!outcome) {
        throw CoreError.store("suggestRelation transaction produced no relation");
      }
      return outcome;
    });
  }

  async pinRelation(input: PinRelationInput): Promise<Relation> {
    this.requireStore();
    parseRelationId(input.relationId);
    return this.enqueue(async () => {
      const current = this.findRelationRecord(this.state(), input.relationId);
      if (current.status === "pinned") return { ...current };
      if (current.status === "dismissed") {
        throw CoreError.conflict(`relation ${current.id} is dismissed`);
      }
      const now = this.clock();
      let pinned: Relation | null = null;
      await this.requireStore().transact((draft) => {
        const relation = this.findRelationRecord(draft, input.relationId);
        if (relation.status === "pinned") {
          pinned = { ...relation };
          return;
        }
        if (relation.status === "dismissed") {
          throw CoreError.conflict(`relation ${relation.id} is dismissed`);
        }
        relation.status = "pinned";
        relation.updatedAtMs = now;
        pinned = { ...relation };
      });
      if (!pinned) throw CoreError.store("pinRelation transaction produced no relation");
      return pinned;
    });
  }

  async dismissRelation(input: DismissRelationInput): Promise<RelationDismissal> {
    this.requireStore();
    parseRelationId(input.relationId);
    return this.enqueue(async () => {
      const current = this.findRelationRecord(this.state(), input.relationId);
      if (current.status === "dismissed") {
        const existing = this.relationDismissalForKey(this.state(), current);
        if (existing) return existing;
      }
      const now = this.clock();
      let dismissal: RelationDismissal | null = null;
      await this.requireStore().transact((draft) => {
        const relation = this.findRelationRecord(draft, input.relationId);
        const key: RelationKeyFields = {
          fromResourceId: relation.fromResourceId,
          toResourceId: relation.toResourceId,
          relationType: relation.relationType,
          fromVersionId: relation.fromVersionId,
          toVersionId: relation.toVersionId,
        };
        const existing = this.relationDismissalForKey(draft, key);
        if (existing) {
          dismissal = existing;
        } else {
          const createdDismissal: RelationDismissal = { ...key, dismissedAtMs: now };
          dismissal = createdDismissal;
          draft.relationDismissals.push({ ...createdDismissal });
        }
        if (relation.status !== "dismissed") {
          relation.status = "dismissed";
          relation.updatedAtMs = now;
        }
      });
      if (!dismissal) throw CoreError.store("dismissRelation transaction produced no dismissal");
      return dismissal;
    });
  }

  async getRelation(relationId: string): Promise<Relation> {
    this.requireStore();
    parseRelationId(relationId);
    return { ...this.findRelationRecord(this.state(), relationId) };
  }

  async listRelations(input: ListRelationsInput): Promise<Relation[]> {
    this.requireStore();
    if (typeof input?.resourceId !== "string" || input.resourceId === "") {
      throw CoreError.invalid("relation resource filter is empty");
    }
    parseContentId(input.resourceId);
    return this.state()
      .relations.filter(
        (row) =>
          row.fromResourceId === input.resourceId ||
          row.toResourceId === input.resourceId,
      )
      .sort(
        (a, b) =>
          b.updatedAtMs - a.updatedAtMs || compareDesc(a.id, b.id),
      )
      .slice(0, MAX_RELATION_LIST_READS)
      .map((row) => ({ ...row }));
  }

  async listRelationCitations(
    input: ListRelationCitationsInput,
  ): Promise<RelationCitationRecord[]> {
    this.requireStore();
    parseRelationId(input.relationId);
    return this.state()
      .relationCitations.filter((row) => row.relationId === input.relationId)
      .sort(
        (a, b) =>
          (a.side < b.side ? -1 : a.side > b.side ? 1 : 0) ||
          a.ordinal - b.ordinal,
      )
      .slice(0, MAX_RELATION_LIST_READS)
      .map((row) => ({ ...row }));
  }

  async listRelationDismissals(
    input: ListRelationDismissalsInput,
  ): Promise<RelationDismissal[]> {
    this.requireStore();
    if (typeof input?.resourceId !== "string" || input.resourceId === "") {
      throw CoreError.invalid("relation dismissal resource filter is empty");
    }
    parseContentId(input.resourceId);
    return this.state()
      .relationDismissals.filter(
        (row) =>
          row.fromResourceId === input.resourceId ||
          row.toResourceId === input.resourceId,
      )
      .sort(
        (a, b) =>
          b.dismissedAtMs - a.dismissedAtMs ||
          compareDesc(a.fromResourceId, b.fromResourceId) ||
          compareDesc(a.toResourceId, b.toResourceId) ||
          compareDesc(a.relationType, b.relationType) ||
          compareDesc(a.fromVersionId, b.fromVersionId) ||
          compareDesc(a.toVersionId, b.toVersionId),
      )
      .slice(0, MAX_RELATION_LIST_READS)
      .map((row) => ({ ...row }));
  }

  private findTaskRecord(state: LibraryStateV1, taskId: string): AgentTaskRecord {
    const task = state.agentTasks.find((row) => row.id === taskId);
    if (!task) throw CoreError.notFound(`agent task ${taskId}`);
    return task;
  }

  private latestTaskForKey(
    state: LibraryStateV1,
    idempotencyKey: string,
  ): AgentTaskRecord | undefined {
    return state.agentTasks
      .filter((row) => row.idempotencyKey === idempotencyKey)
      .sort((a, b) => b.createdAtMs - a.createdAtMs || compareDesc(a.id, b.id))[0];
  }

  private activeTaskForKey(
    state: LibraryStateV1,
    idempotencyKey: string,
  ): AgentTaskRecord | undefined {
    return state.agentTasks.find(
      (row) => row.idempotencyKey === idempotencyKey && isTaskActive(row),
    );
  }

  private summaryView(
    state: LibraryStateV1,
    summary: LibraryStateV1["summaries"][number],
  ): Summary {
    const claims = state.summaryClaims
      .filter((row) => row.summaryResourceId === summary.resourceId)
      .sort((a, b) => a.ordinal - b.ordinal)
      .map((claim) => ({
        ...claim,
        citations: state.summaryCitations
          .filter(
            (row) =>
              row.summaryResourceId === summary.resourceId &&
              row.claimOrdinal === claim.ordinal,
          )
          .sort((a, b) => a.ordinal - b.ordinal)
          .map((row) => toAnchor(row)),
      }));
    return { ...summary, claims };
  }

  private chatMessageView(
    state: LibraryStateV1,
    message: ChatMessageRecord,
  ): ChatMessage {
    return {
      ...message,
      citations: state.chatCitations
        .filter((row) => row.messageId === message.id)
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((row) => toAnchor(row)),
    };
  }

  private async prepareAgentCitations(
    state: LibraryStateV1,
    contentId: string,
    citations: AgentCitationInputAnchor[],
    owner: string,
  ): Promise<CitationAnchor[]> {
    const prepared: CitationAnchor[] = [];
    const blobCache = new Map<string, string>();
    for (const raw of citations) {
      if (!raw || typeof raw !== "object") {
        throw CoreError.invalid(`${owner} citation is not an object`);
      }
      if (typeof raw.versionId !== "string" || typeof raw.blockId !== "string") {
        throw CoreError.invalid(`${owner} citation version and block must be strings`);
      }
      parseVersionId(raw.versionId);
      parseBlockId(raw.blockId);
      const version = this.findVersion(state, raw.versionId);
      if (version.contentId !== contentId) {
        throw CoreError.invalid(
          `${owner} citation version ${raw.versionId} belongs to ${version.contentId}, not ${contentId}`,
        );
      }
      if (version.state !== "succeeded") {
        throw CoreError.conflict(
          `${owner} citations require a finalized successful version`,
        );
      }
      const block = state.blocks.find((candidate) => candidate.id === raw.blockId);
      if (!block) throw CoreError.notFound(`block ${raw.blockId}`);
      if (block.versionId !== raw.versionId || block.contentId !== contentId) {
        throw CoreError.invalid(
          `${owner} citation block ${raw.blockId} does not belong to its version and item`,
        );
      }
      const range = newRuneRange(raw.startRune, raw.endRune);
      if (range.start < block.startRune || range.end > block.endRune) {
        throw CoreError.invalid(
          `${owner} citation range ${range.start}..${range.end} is outside block ${block.startRune}..${block.endRune}`,
        );
      }
      const page = raw.page === undefined ? block.page : raw.page;
      if (page !== block.page) {
        throw CoreError.invalid(
          `${owner} citation page ${String(page)} does not match block page ${String(block.page)}`,
        );
      }
      if (typeof raw.quote !== "string" || raw.quote === "") {
        throw CoreError.invalid(`${owner} citation quote is empty`);
      }
      if (runeCount(raw.quote) !== range.end - range.start) {
        throw CoreError.invalid(`${owner} citation quote does not match its range`);
      }
      let normalized = blobCache.get(version.id);
      if (normalized === undefined) {
        normalized = await this.requireStore().blobText(version.normalizedHash);
        blobCache.set(version.id, normalized);
      }
      const slice = sliceRuneArray(runeArray(normalized), range.start, range.end);
      if (slice !== raw.quote) {
        throw CoreError.invalid(
          `${owner} citation quote does not match the normalized range`,
        );
      }
      prepared.push({
        versionId: raw.versionId,
        blockId: raw.blockId,
        startRune: range.start,
        endRune: range.end,
        quote: raw.quote,
        page,
      });
    }
    return prepared;
  }

  async submitTask(input: SubmitTaskInput): Promise<SubmitTaskOutcome> {
    this.requireStore();
    validateTaskSubmission(input);
    const wanted = taskIdentityKey(input);
    return this.enqueue(async () => {
      const state = this.state();
      this.findItem(state, input.contentId);
      const active = this.activeTaskForKey(state, input.idempotencyKey);
      if (active) {
        if (taskIdentityKey(active) === wanted) {
          return { task: { ...active }, created: false };
        }
        throw CoreError.conflict(
          `idempotency key ${input.idempotencyKey} already belongs to agent task ${active.id} with different task fields`,
        );
      }
      const latest = this.latestTaskForKey(state, input.idempotencyKey);
      if (latest && latest.state === "succeeded") {
        if (taskIdentityKey(latest) === wanted) {
          return { task: { ...latest }, created: false };
        }
        throw CoreError.conflict(
          `idempotency key ${input.idempotencyKey} already belongs to agent task ${latest.id} with different task fields`,
        );
      }
      const now = this.clock();
      let outcome: SubmitTaskOutcome | null = null;
      await this.requireStore().transact((draft) => {
        this.findItem(draft, input.contentId);
        const racedActive = this.activeTaskForKey(draft, input.idempotencyKey);
        if (racedActive) {
          if (taskIdentityKey(racedActive) === wanted) {
            outcome = { task: { ...racedActive }, created: false };
            return;
          }
          throw CoreError.conflict(
            `idempotency key ${input.idempotencyKey} already belongs to agent task ${racedActive.id} with different task fields`,
          );
        }
        const racedLatest = this.latestTaskForKey(draft, input.idempotencyKey);
        if (racedLatest && racedLatest.state === "succeeded") {
          if (taskIdentityKey(racedLatest) === wanted) {
            outcome = { task: { ...racedLatest }, created: false };
            return;
          }
          throw CoreError.conflict(
            `idempotency key ${input.idempotencyKey} already belongs to agent task ${racedLatest.id} with different task fields`,
          );
        }
        const task: AgentTaskRecord = {
          id: newTaskId(),
          kind: input.kind,
          state: "queued",
          agentId: input.agentId,
          provider: input.provider,
          modelId: input.modelId,
          language: input.language,
          idempotencyKey: input.idempotencyKey,
          contentId: input.contentId,
          parentTaskId: racedLatest?.id ?? "",
          resultResourceId: "",
          attempts: 1,
          errorCode: "",
          errorMessage: "",
          createdAtMs: now,
          updatedAtMs: now,
          startedAtMs: null,
          firstResultAtMs: null,
          completedAtMs: null,
        };
        draft.agentTasks.push(task);
        if (input.kind === "chat" && input.question !== undefined) {
          const sequence = draft.chatMessages
            .filter((row) => row.contentId === task.contentId)
            .reduce((max, row) => Math.max(max, row.sequence), 0) + 1;
          draft.chatMessages.push({
            id: newMessageId(),
            contentId: task.contentId,
            taskId: task.id,
            role: "user",
            content: input.question,
            agentId: "",
            modelId: "",
            language: "",
            sequence,
            createdAtMs: now,
          });
        }
        outcome = { task: { ...task }, created: true };
      });
      if (!outcome) throw CoreError.store("submitTask transaction produced no task");
      return outcome;
    });
  }

  async regenerateTask(input: RegenerateTaskInput): Promise<SubmitTaskOutcome> {
    this.requireStore();
    validateTaskSubmission(input);
    const wanted = taskIdentityKey(input);
    return this.enqueue(async () => {
      const state = this.state();
      this.findItem(state, input.contentId);
      const active = this.activeTaskForKey(state, input.idempotencyKey);
      if (active) {
        throw CoreError.conflict(`agent task ${active.id} is still ${active.state}`);
      }
      const latest = this.latestTaskForKey(state, input.idempotencyKey);
      if (latest && taskIdentityKey(latest) !== wanted) {
        throw CoreError.conflict(
          `idempotency key ${input.idempotencyKey} already belongs to agent task ${latest.id} with different task fields`,
        );
      }
      const now = this.clock();
      let outcome: SubmitTaskOutcome | null = null;
      await this.requireStore().transact((draft) => {
        this.findItem(draft, input.contentId);
        const racedActive = this.activeTaskForKey(draft, input.idempotencyKey);
        if (racedActive) {
          throw CoreError.conflict(`agent task ${racedActive.id} is still ${racedActive.state}`);
        }
        const racedLatest = this.latestTaskForKey(draft, input.idempotencyKey);
        if (racedLatest && taskIdentityKey(racedLatest) !== wanted) {
          throw CoreError.conflict(
            `idempotency key ${input.idempotencyKey} already belongs to agent task ${racedLatest.id} with different task fields`,
          );
        }
        const task: AgentTaskRecord = {
          id: newTaskId(),
          kind: input.kind,
          state: "queued",
          agentId: input.agentId,
          provider: input.provider,
          modelId: input.modelId,
          language: input.language,
          idempotencyKey: input.idempotencyKey,
          contentId: input.contentId,
          parentTaskId: racedLatest?.id ?? "",
          resultResourceId: "",
          attempts: 1,
          errorCode: "",
          errorMessage: "",
          createdAtMs: now,
          updatedAtMs: now,
          startedAtMs: null,
          firstResultAtMs: null,
          completedAtMs: null,
        };
        draft.agentTasks.push(task);
        outcome = { task: { ...task }, created: true };
      });
      if (!outcome) throw CoreError.store("regenerateTask transaction produced no task");
      return outcome;
    });
  }

  async startTask(input: StartTaskInput): Promise<AgentTask> {
    this.requireStore();
    parseTaskId(input.taskId);
    return this.enqueue(async () => {
      const current = this.findTaskRecord(this.state(), input.taskId);
      if (current.state !== "queued") {
        throw CoreError.conflict(`agent task ${current.id} is ${current.state}, not queued`);
      }
      const now = this.clock();
      let started: AgentTask | null = null;
      await this.requireStore().transact((draft) => {
        const task = this.findTaskRecord(draft, input.taskId);
        if (task.state !== "queued") {
          throw CoreError.conflict(`agent task ${task.id} is ${task.state}, not queued`);
        }
        task.state = "running";
        task.startedAtMs = now;
        task.updatedAtMs = now;
        started = { ...task };
      });
      if (!started) throw CoreError.store("startTask transaction produced no task");
      return started;
    });
  }

  // Streamed text itself is not persisted, matching the legacy
  // in-memory stream buffers. The first delta stamps
  // firstResultAtMs in one transact; later deltas return the running
  // task unchanged. The runner accumulates text and passes the final
  // content to the completion methods.
  async streamTaskText(input: StreamTaskTextInput): Promise<AgentTask> {
    this.requireStore();
    parseTaskId(input.taskId);
    if (typeof input.text !== "string" || input.text === "") {
      throw CoreError.invalid("streamed task text is empty");
    }
    return this.enqueue(async () => {
      const current = this.findTaskRecord(this.state(), input.taskId);
      if (current.state !== "running") {
        throw CoreError.conflict(`agent task ${current.id} is ${current.state}, not running`);
      }
      if (current.firstResultAtMs !== null) return { ...current };
      const now = this.clock();
      let streamed: AgentTask | null = null;
      await this.requireStore().transact((draft) => {
        const task = this.findTaskRecord(draft, input.taskId);
        if (task.state !== "running") {
          throw CoreError.conflict(`agent task ${task.id} is ${task.state}, not running`);
        }
        if (task.firstResultAtMs === null) {
          task.firstResultAtMs = now;
          task.updatedAtMs = now;
        }
        streamed = { ...task };
      });
      if (!streamed) throw CoreError.store("streamTaskText transaction produced no task");
      return streamed;
    });
  }

  async cancelTask(input: CancelTaskInput): Promise<AgentTask> {
    this.requireStore();
    parseTaskId(input.taskId);
    return this.enqueue(async () => {
      const current = this.findTaskRecord(this.state(), input.taskId);
      if (!isTaskActive(current)) {
        throw CoreError.conflict(`agent task ${current.id} is ${current.state}, not active`);
      }
      const now = this.clock();
      let cancelled: AgentTask | null = null;
      await this.requireStore().transact((draft) => {
        const task = this.findTaskRecord(draft, input.taskId);
        if (!isTaskActive(task)) {
          throw CoreError.conflict(`agent task ${task.id} is ${task.state}, not active`);
        }
        task.state = "cancelled";
        task.completedAtMs = now;
        task.updatedAtMs = now;
        task.resultResourceId = "";
        task.errorCode = "";
        task.errorMessage = "";
        cancelled = { ...task };
      });
      if (!cancelled) throw CoreError.store("cancelTask transaction produced no task");
      return cancelled;
    });
  }

  async failTask(input: FailTaskInput): Promise<AgentTask> {
    this.requireStore();
    parseTaskId(input.taskId);
    if (typeof input.errorCode !== "string" || input.errorCode.trim() === "") {
      throw CoreError.invalid("task failure code is empty");
    }
    if (typeof input.errorMessage !== "string" || input.errorMessage.trim() === "") {
      throw CoreError.invalid("task failure message is empty");
    }
    return this.enqueue(async () => {
      const current = this.findTaskRecord(this.state(), input.taskId);
      if (!isTaskActive(current)) {
        throw CoreError.conflict(`agent task ${current.id} is ${current.state}, not active`);
      }
      const now = this.clock();
      let failed: AgentTask | null = null;
      await this.requireStore().transact((draft) => {
        const task = this.findTaskRecord(draft, input.taskId);
        if (!isTaskActive(task)) {
          throw CoreError.conflict(`agent task ${task.id} is ${task.state}, not active`);
        }
        task.state = "failed";
        task.completedAtMs = now;
        task.updatedAtMs = now;
        task.resultResourceId = "";
        task.errorCode = input.errorCode;
        task.errorMessage = input.errorMessage;
        failed = { ...task };
      });
      if (!failed) throw CoreError.store("failTask transaction produced no task");
      return failed;
    });
  }

  async completeSummaryTask(
    input: CompleteSummaryTaskInput,
  ): Promise<CompleteSummaryTaskOutcome> {
    this.requireStore();
    parseTaskId(input.taskId);
    if (input.partial !== undefined && typeof input.partial !== "boolean") {
      throw CoreError.invalid("summary partial flag must be a boolean");
    }
    if (input.coverage !== undefined && typeof input.coverage !== "string") {
      throw CoreError.invalid("summary coverage must be a string");
    }
    if (!Array.isArray(input.claims) || input.claims.length === 0) {
      throw CoreError.invalid("summary has no claims");
    }
    const claimsInput: SummaryClaimInput[] = input.claims;
    return this.enqueue(async () => {
      const state = this.state();
      const task = this.findTaskRecord(state, input.taskId);
      if (task.kind !== "summarize") {
        throw CoreError.invalid(`agent task ${task.id} is ${task.kind}, not summarize`);
      }
      if (task.state !== "running") {
        throw CoreError.conflict(`agent task ${task.id} is ${task.state}, not running`);
      }
      this.findItem(state, task.contentId);
      const preparedClaims: { text: string; citations: CitationAnchor[] }[] = [];
      for (let index = 0; index < claimsInput.length; index++) {
        const claim = claimsInput[index];
        if (!claim || typeof claim !== "object") {
          throw CoreError.invalid(`summary claim ${index} is not an object`);
        }
        if (typeof claim.text !== "string" || claim.text.trim() === "") {
          throw CoreError.invalid(`summary claim ${index} is empty`);
        }
        if (!Array.isArray(claim.citations) || claim.citations.length === 0) {
          throw CoreError.invalid(`summary claim ${index} has no citations`);
        }
        const citations = await this.prepareAgentCitations(
          state,
          task.contentId,
          claim.citations,
          `summary claim ${index}`,
        );
        preparedClaims.push({ text: claim.text, citations });
      }
      const now = this.clock();
      let outcome: CompleteSummaryTaskOutcome | null = null;
      await this.requireStore().transact((draft) => {
        const draftTask = this.findTaskRecord(draft, input.taskId);
        if (draftTask.kind !== "summarize") {
          throw CoreError.invalid(`agent task ${draftTask.id} is ${draftTask.kind}, not summarize`);
        }
        if (draftTask.state !== "running") {
          throw CoreError.conflict(`agent task ${draftTask.id} is ${draftTask.state}, not running`);
        }
        this.findItem(draft, draftTask.contentId);
        const version =
          draft.summaries
            .filter((row) => row.contentId === draftTask.contentId)
            .reduce((max, row) => Math.max(max, row.version), 0) + 1;
        const resourceId = newResourceId();
        const summaryRecord: LibraryStateV1["summaries"][number] = {
          resourceId,
          contentId: draftTask.contentId,
          taskId: draftTask.id,
          version,
          agentId: draftTask.agentId,
          modelId: draftTask.modelId,
          language: draftTask.language,
          partial: input.partial ?? false,
          coverage: input.coverage ?? "",
          createdAtMs: now,
        };
        draft.summaries.push(summaryRecord);
        const claims: Summary["claims"] = preparedClaims.map((claim, claimOrdinal) => {
          draft.summaryClaims.push({
            summaryResourceId: resourceId,
            ordinal: claimOrdinal,
            text: claim.text,
          });
          claim.citations.forEach((citation, ordinal) => {
            draft.summaryCitations.push({
              summaryResourceId: resourceId,
              claimOrdinal,
              ordinal,
              ...citation,
            });
          });
          return {
            summaryResourceId: resourceId,
            ordinal: claimOrdinal,
            text: claim.text,
            citations: claim.citations.map((citation) => ({ ...citation })),
          };
        });
        draftTask.state = "succeeded";
        draftTask.resultResourceId = resourceId;
        draftTask.completedAtMs = now;
        draftTask.updatedAtMs = now;
        draftTask.errorCode = "";
        draftTask.errorMessage = "";
        outcome = {
          task: { ...draftTask },
          summary: { ...summaryRecord, claims },
        };
      });
      if (!outcome) throw CoreError.store("completeSummaryTask transaction produced no summary");
      return outcome;
    });
  }

  async completeChatTask(input: CompleteChatTaskInput): Promise<CompleteChatTaskOutcome> {
    this.requireStore();
    parseTaskId(input.taskId);
    if (typeof input.content !== "string" || input.content.trim() === "") {
      throw CoreError.invalid("chat assistant content is empty");
    }
    if (input.citations !== undefined && !Array.isArray(input.citations)) {
      throw CoreError.invalid("chat citations must be an array");
    }
    const citationsInput: AgentCitationInputAnchor[] = input.citations ?? [];
    return this.enqueue(async () => {
      const state = this.state();
      const task = this.findTaskRecord(state, input.taskId);
      if (task.kind !== "chat") {
        throw CoreError.invalid(`agent task ${task.id} is ${task.kind}, not chat`);
      }
      if (task.state !== "running") {
        throw CoreError.conflict(`agent task ${task.id} is ${task.state}, not running`);
      }
      this.findItem(state, task.contentId);
      const prepared = await this.prepareAgentCitations(
        state,
        task.contentId,
        citationsInput,
        "chat",
      );
      const now = this.clock();
      let outcome: CompleteChatTaskOutcome | null = null;
      await this.requireStore().transact((draft) => {
        const draftTask = this.findTaskRecord(draft, input.taskId);
        if (draftTask.kind !== "chat") {
          throw CoreError.invalid(`agent task ${draftTask.id} is ${draftTask.kind}, not chat`);
        }
        if (draftTask.state !== "running") {
          throw CoreError.conflict(`agent task ${draftTask.id} is ${draftTask.state}, not running`);
        }
        this.findItem(draft, draftTask.contentId);
        const sequence =
          draft.chatMessages
            .filter((row) => row.contentId === draftTask.contentId)
            .reduce((max, row) => Math.max(max, row.sequence), 0) + 1;
        const messageId = newMessageId();
        const messageRecord: ChatMessageRecord = {
          id: messageId,
          contentId: draftTask.contentId,
          taskId: draftTask.id,
          role: "assistant",
          content: input.content,
          agentId: draftTask.agentId,
          modelId: draftTask.modelId,
          language: draftTask.language,
          sequence,
          createdAtMs: now,
        };
        draft.chatMessages.push(messageRecord);
        prepared.forEach((citation, ordinal) => {
          draft.chatCitations.push({ messageId, ordinal, ...citation });
        });
        draftTask.state = "succeeded";
        draftTask.resultResourceId = messageId;
        draftTask.completedAtMs = now;
        draftTask.updatedAtMs = now;
        draftTask.errorCode = "";
        draftTask.errorMessage = "";
        outcome = {
          task: { ...draftTask },
          message: {
            ...messageRecord,
            citations: prepared.map((citation) => ({ ...citation })),
          },
        };
      });
      if (!outcome) throw CoreError.store("completeChatTask transaction produced no message");
      return outcome;
    });
  }

  private applyAgentTagOperation(
    draft: LibraryStateV1,
    op: AgentTagOperation,
    context: { index: number; taskId: string; now: number },
  ): TagOperationOutcome {
    const label = `tag operation ${context.index + 1}`;
    switch (op.kind) {
      case "create": {
        const outcome = this.applyCreateTagToDraft(
          draft,
          op.name,
          "agent",
          context.now,
          context.taskId,
        );
        return { kind: "create", changed: outcome.created, tag: outcome.tag };
      }
      case "assign": {
        const tag = this.tagByNameOrAlias(draft, op.name);
        if (!tag) {
          throw CoreError.invalid(`${label}: tag "${op.name}" does not exist`);
        }
        if (!draft.items.some((item) => item.id === op.resourceId)) {
          throw CoreError.notFound(`${label} resource ${op.resourceId}`);
        }
        const outcome = this.applyAssignTagToDraft(
          draft,
          {
            tagId: tag.id,
            resourceId: op.resourceId,
            origin: "agent",
            reason: op.reason,
            taskId: context.taskId,
          },
          context.now,
        );
        return {
          kind: "assign",
          changed: outcome.created,
          tag: { ...tag },
          assignment: outcome.assignment,
        };
      }
      case "merge": {
        const source = this.tagByNameIncludingMerged(draft, op.source);
        if (!source) {
          throw CoreError.invalid(`${label}: tag "${op.source}" does not exist`);
        }
        const target = this.tagByNameOrAlias(draft, op.target);
        if (!target) {
          throw CoreError.invalid(`${label}: tag "${op.target}" does not exist`);
        }
        if (source.id === target.id) {
          throw CoreError.invalid(
            `${label}: cannot merge tag "${op.source}" into itself`,
          );
        }
        const outcome = this.applyTagMergeToDraft(
          draft,
          {
            sourceTagId: source.id,
            targetTagId: target.id,
            origin: "agent",
            taskId: context.taskId,
            requestedSourceName: op.source,
            requestedTargetName: op.target,
          },
          context.now,
          newTagMergeId(),
        );
        return { kind: "merge", changed: outcome.changed, merge: outcome.merge };
      }
      case "delete-proposal": {
        const tag = this.tagByNameIncludingMerged(draft, op.name);
        if (!tag) {
          throw CoreError.invalid(`${label} proposes deleting an unknown tag`);
        }
        if (tag.mergedInto !== "") {
          throw CoreError.invalid(`${label} proposes deleting a merged tag`);
        }
        if (
          draft.tags.some((candidate) => candidate.mergedInto === tag.id)
        ) {
          throw CoreError.invalid(`${label} proposes deleting a merge target`);
        }
        if (!draft.tagDeleteProposals) draft.tagDeleteProposals = [];
        const proposals = draft.tagDeleteProposals;
        const existing = proposals.find(
          (row) => row.taskId === context.taskId && row.tagId === tag.id,
        );
        if (existing) {
          return {
            kind: "delete-proposal",
            changed: false,
            tag: { ...tag },
            proposal: { ...existing },
          };
        }
        const proposal: TagDeleteProposalRecord = {
          id: newTagDeleteProposalId(),
          taskId: context.taskId,
          tagId: tag.id,
          tagName: tag.name,
          ...(op.name !== tag.name ? { requestedName: op.name } : {}),
          reason: op.reason,
          createdAtMs: context.now,
          resolvedAtMs: null,
        };
        proposals.push(proposal);
        return {
          kind: "delete-proposal",
          changed: true,
          tag: { ...tag },
          proposal: { ...proposal },
        };
      }
      default:
        throw CoreError.invalid(
          `${label} has an unknown kind "${String((op as { kind?: unknown }).kind)}"`,
        );
    }
  }

  private replayTagOperationOutcome(
    state: LibraryStateV1,
    task: AgentTaskRecord,
    op: AgentTagOperation,
  ): TagOperationOutcome {
    const taskId = task.id;
    switch (op.kind) {
      case "create": {
        const candidate =
          this.tagByNameOrAlias(state, op.name) ??
          this.tagByNameIncludingMerged(state, op.name);
        const createdAfterTask =
          candidate !== undefined &&
          task.completedAtMs !== null &&
          candidate.createdAtMs > task.completedAtMs;
        const tag =
          candidate !== undefined && !createdAfterTask ? candidate : undefined;
        return {
          kind: "create",
          changed: false,
          ...(tag ? { tag: { ...tag } } : {}),
        };
      }
      case "assign": {
        const activeTag = this.tagByNameOrAlias(state, op.name);
        const anyTag = this.tagByNameIncludingMerged(state, op.name);
        const candidateIds = new Set<string>();
        if (activeTag) candidateIds.add(activeTag.id);
        if (anyTag) candidateIds.add(anyTag.id);
        const assignment = state.tagAssignments.find(
          (row) =>
            row.taskId === taskId &&
            row.resourceId === op.resourceId &&
            candidateIds.has(row.tagId),
        );
        const tag = assignment
          ? state.tags.find((candidate) => candidate.id === assignment.tagId)
          : undefined;
        return {
          kind: "assign",
          changed: false,
          ...(tag ? { tag: { ...tag } } : {}),
          ...(assignment ? { assignment: { ...assignment } } : {}),
        };
      }
      case "merge": {
        const source = this.tagByNameIncludingMerged(state, op.source);
        const target =
          this.tagByNameOrAlias(state, op.target) ??
          this.tagByNameIncludingMerged(state, op.target);
        const sourceAlias = state.tagAliases.find((row) => row.name === op.source);
        const matches = (row: TagMerge): boolean => {
          const sourceMatch =
            row.sourceName === op.source ||
            row.requestedSourceName === op.source ||
            (source !== undefined &&
              (row.sourceTagId === source.id || row.sourceName === source.name)) ||
            (sourceAlias !== undefined &&
              (sourceAlias.originTagId === row.sourceTagId ||
                (sourceAlias.originTagId === "" &&
                  sourceAlias.tagId === row.sourceTagId)));
          const targetMatch =
            row.targetName === op.target ||
            row.requestedTargetName === op.target ||
            (target !== undefined &&
              (row.targetTagId === target.id || row.targetName === target.name));
          return sourceMatch && targetMatch;
        };
        const owned = state.tagMerges.filter(
          (row) => row.taskId === taskId && matches(row),
        );
        const legacy = state.tagMerges.filter(
          (row) =>
            row.taskId === undefined &&
            row.origin === "agent" &&
            task.completedAtMs !== null &&
            row.createdAtMs === task.completedAtMs &&
            matches(row),
        );
        const candidates = owned.length > 0 ? owned : legacy;
        const merge = candidates.length === 1 ? candidates[0] : undefined;
        return {
          kind: "merge",
          changed: false,
          ...(merge ? { merge: { ...merge } } : {}),
        };
      }
      case "delete-proposal": {
        const resolved = this.tagByNameIncludingMerged(state, op.name);
        const proposal = (state.tagDeleteProposals ?? []).find(
          (row) =>
            row.taskId === taskId &&
            (row.tagName === op.name ||
              row.requestedName === op.name ||
              (resolved !== undefined && row.tagId === resolved.id)),
        );
        const tag = proposal
          ? state.tags.find((candidate) => candidate.id === proposal.tagId)
          : undefined;
        return {
          kind: "delete-proposal",
          changed: false,
          ...(tag ? { tag: { ...tag } } : {}),
          ...(proposal ? { proposal: { ...proposal } } : {}),
        };
      }
    }
  }

  private relationsCompletionReplay(
    state: LibraryStateV1,
    task: AgentTaskRecord,
    proposals: RelationProposalInput[],
    keyFor: (proposal: RelationProposalInput) => RelationKeyFields,
    recommendations: RelationRecommendationInput[],
    tagOperations: AgentTagOperation[],
  ): CompleteRelationsTaskOutcome {
    const relations: Relation[] = [];
    const seenIds = new Set<string>();
    for (const proposal of proposals) {
      const wanted = relationKeyOf(keyFor(proposal));
      const found = state.relations.find((row) => relationKeyOf(row) === wanted);
      if (found && !seenIds.has(found.id)) {
        seenIds.add(found.id);
        relations.push({ ...found });
      }
    }
    for (const row of state.relations) {
      if (row.taskId === task.id && !seenIds.has(row.id)) {
        seenIds.add(row.id);
        relations.push({ ...row });
      }
    }
    const storedRecommendations = [...(state.readingRecommendations ?? [])]
      .filter((row) => row.taskId === task.id)
      .sort(
        (a, b) =>
          a.createdAtMs - b.createdAtMs || (a.id < b.id ? -1 : 1),
      );
    const orderedRecommendations: ReadingRecommendationRecord[] = [];
    const seenRecommendations = new Set<string>();
    for (const recommendation of recommendations) {
      const found = storedRecommendations.find(
        (row) => row.contentId === recommendation.targetId,
      );
      if (found && !seenRecommendations.has(found.id)) {
        seenRecommendations.add(found.id);
        orderedRecommendations.push({ ...found });
      }
    }
    for (const row of storedRecommendations) {
      if (!seenRecommendations.has(row.id)) {
        seenRecommendations.add(row.id);
        orderedRecommendations.push({ ...row });
      }
    }
    return {
      task: { ...task },
      relations,
      recommendations: orderedRecommendations,
      tagOperations: tagOperations.map((op) =>
        this.replayTagOperationOutcome(state, task, op),
      ),
    };
  }

  async completeRelationsTask(
    input: CompleteRelationsTaskInput,
  ): Promise<CompleteRelationsTaskOutcome> {
    this.requireStore();
    parseTaskId(input.taskId);
    if (!Array.isArray(input.proposals)) {
      throw CoreError.invalid("relation proposals must be an array");
    }
    if (input.proposals.length > MAX_RELATION_PROPOSALS) {
      throw CoreError.invalid(
        `at most ${MAX_RELATION_PROPOSALS} relations per task are allowed`,
      );
    }
    input.proposals.forEach((proposal, index) => {
      if (!proposal || typeof proposal !== "object") {
        throw CoreError.invalid(`relation proposal ${index + 1} is not an object`);
      }
      parseContentId(proposal.targetId);
      if (!isRelationType(proposal.relationType)) {
        throw CoreError.invalid(`relation proposal ${index + 1} type is invalid`);
      }
      if (typeof proposal.rationale !== "string" || proposal.rationale.trim() === "") {
        throw CoreError.invalid(`relation proposal ${index + 1} rationale is empty`);
      }
      if (!Array.isArray(proposal.citations) || proposal.citations.length === 0) {
        throw CoreError.invalid(`relation proposal ${index + 1} has no citations`);
      }
      if (proposal.fromVersionId !== undefined && typeof proposal.fromVersionId !== "string") {
        throw CoreError.invalid(`relation proposal ${index + 1} from version must be a string`);
      }
      if (proposal.toVersionId !== undefined && typeof proposal.toVersionId !== "string") {
        throw CoreError.invalid(`relation proposal ${index + 1} to version must be a string`);
      }
    });
    const recommendations = validateRelationRecommendations(input.recommendations);
    const tagOperations = validateAgentTagOperations(input.tagOperations);
    return this.enqueue(async () => {
      const state = this.state();
      const task = this.findTaskRecord(state, input.taskId);
      if (task.kind !== "discover_relations") {
        throw CoreError.invalid(`agent task ${task.id} is ${task.kind}, not discover_relations`);
      }
      if (task.state !== "running" && task.state !== "succeeded") {
        throw CoreError.conflict(`agent task ${task.id} is ${task.state}, not running`);
      }
      this.findItem(state, task.contentId);
      const keyFor = (proposal: RelationProposalInput): RelationKeyFields => ({
        fromResourceId: task.contentId,
        toResourceId: proposal.targetId,
        relationType: proposal.relationType,
        fromVersionId:
          proposal.fromVersionId ??
          proposal.citations.find((citation) => citation?.side === "from")?.versionId ??
          "",
        toVersionId:
          proposal.toVersionId ??
          proposal.citations.find((citation) => citation?.side === "to")?.versionId ??
          "",
      });
      if (task.state === "succeeded") {
        return this.relationsCompletionReplay(
          state,
          task,
          input.proposals,
          keyFor,
          recommendations,
          tagOperations,
        );
      }
      type PreparedRelation = {
        index: number;
        proposal: RelationProposalInput;
        key: RelationKeyFields;
        evidenceText: string;
        citations: Omit<RelationCitationRecord, "relationId">[];
      };
      const prepared: PreparedRelation[] = [];
      const skipped = new Set<number>();
      const existingByIndex = new Map<number, Relation>();
      for (const [index, proposal] of input.proposals.entries()) {
        const key = keyFor(proposal);
        if (this.relationDismissalForKey(state, key) !== undefined) {
          skipped.add(index);
          continue;
        }
        const existing = state.relations.find(
          (row) => relationKeyOf(row) === relationKeyOf(key),
        );
        if (existing && existing.status !== "dismissed") {
          existingByIndex.set(index, { ...existing });
          continue;
        }
        if (existing) {
          throw CoreError.conflict(
            "relation suggestion was dismissed for this version pair",
          );
        }
        const evidence = await this.prepareRelationCitations(state, {
          fromResourceId: task.contentId,
          toResourceId: proposal.targetId,
          citations: proposal.citations.map((citation) => ({ ...citation })),
        });
        prepared.push({
          index,
          proposal,
          key,
          evidenceText: evidence.evidenceText,
          citations: evidence.citations,
        });
      }
      const now = this.clock();
      let outcome: CompleteRelationsTaskOutcome | null = null;
      await this.requireStore().transact((draft) => {
        const draftTask = this.findTaskRecord(draft, input.taskId);
        if (draftTask.kind !== "discover_relations") {
          throw CoreError.invalid(`agent task ${draftTask.id} is ${draftTask.kind}, not discover_relations`);
        }
        if (draftTask.state === "succeeded") {
          outcome = this.relationsCompletionReplay(
            draft,
            draftTask,
            input.proposals,
            keyFor,
            recommendations,
            tagOperations,
          );
          return;
        }
        if (draftTask.state !== "running") {
          throw CoreError.conflict(`agent task ${draftTask.id} is ${draftTask.state}, not running`);
        }
        this.findItem(draft, draftTask.contentId);
        const createdByIndex = new Map<number, Relation>();
        let firstCreatedId = "";
        for (const item of prepared) {
          this.findItem(draft, item.proposal.targetId);
          this.checkRelationVersionOwnership(
            draft,
            item.key.fromVersionId,
            draftTask.contentId,
            "from",
          );
          this.checkRelationVersionOwnership(
            draft,
            item.key.toVersionId,
            item.proposal.targetId,
            "to",
          );
          if (this.relationDismissalForKey(draft, item.key) !== undefined) {
            continue;
          }
          const raced = draft.relations.find(
            (row) => relationKeyOf(row) === relationKeyOf(item.key),
          );
          if (raced && raced.status !== "dismissed") {
            createdByIndex.set(item.index, { ...raced });
            continue;
          }
          if (raced) {
            throw CoreError.conflict(
              "relation suggestion was dismissed for this version pair",
            );
          }
          const relation: RelationRecord = {
            id: newRelationId(),
            ...item.key,
            rationale: item.proposal.rationale,
            evidence: item.evidenceText,
            origin: "agent",
            status: "suggested",
            taskId: draftTask.id,
            createdAtMs: now,
            updatedAtMs: now,
          };
          draft.relations.push(relation);
          for (const citation of item.citations) {
            draft.relationCitations.push({ relationId: relation.id, ...citation });
          }
          createdByIndex.set(item.index, { ...relation });
          if (firstCreatedId === "") firstCreatedId = relation.id;
        }
        const relations: Relation[] = [];
        input.proposals.forEach((_, index) => {
          if (skipped.has(index)) return;
          const found = existingByIndex.get(index) ?? createdByIndex.get(index);
          if (found) relations.push({ ...found });
        });
        if (!draft.readingRecommendations) draft.readingRecommendations = [];
        const storedRecommendations = draft.readingRecommendations;
        const recommendationRows: ReadingRecommendationRecord[] = [];
        recommendations.forEach((recommendation, index) => {
          const label = `recommendation ${index + 1}`;
          if (recommendation.targetId === draftTask.contentId) {
            throw CoreError.invalid(`${label} targets the task item itself`);
          }
          const target = draft.items.find(
            (item) => item.id === recommendation.targetId,
          );
          if (!target) {
            throw CoreError.notFound(`${label} target ${recommendation.targetId}`);
          }
          if (target.readingState !== "unread" || target.archivedAtMs !== null) {
            throw CoreError.invalid(`${label} targets an item that is not unread`);
          }
          const existingRow = storedRecommendations.find(
            (row) =>
              row.taskId === draftTask.id &&
              row.contentId === recommendation.targetId,
          );
          if (existingRow) {
            recommendationRows.push({ ...existingRow });
            return;
          }
          const row: ReadingRecommendationRecord = {
            id: newRecommendationId(),
            contentId: recommendation.targetId,
            taskId: draftTask.id,
            reason: recommendation.reason,
            status: "suggested",
            createdAtMs: now,
            dismissedAtMs: null,
          };
          storedRecommendations.push(row);
          recommendationRows.push({ ...row });
        });
        const tagOperationRows = tagOperations.map((op, index) =>
          this.applyAgentTagOperation(draft, op, {
            index,
            taskId: draftTask.id,
            now,
          }),
        );
        draftTask.state = "succeeded";
        draftTask.resultResourceId = firstCreatedId;
        draftTask.completedAtMs = now;
        draftTask.updatedAtMs = now;
        draftTask.errorCode = "";
        draftTask.errorMessage = "";
        outcome = {
          task: { ...draftTask },
          relations,
          recommendations: recommendationRows,
          tagOperations: tagOperationRows,
        };
      });
      if (!outcome) {
        throw CoreError.store("completeRelationsTask transaction produced no task");
      }
      return outcome;
    });
  }

  async getTask(taskId: string): Promise<AgentTask> {
    this.requireStore();
    parseTaskId(taskId);
    return { ...this.findTaskRecord(this.state(), taskId) };
  }

  async listTasks(input: ListTasksInput = {}): Promise<AgentTask[]> {
    this.requireStore();
    const contentId = input?.contentId;
    const kind = input?.kind;
    const stateFilter = input?.state;
    if (contentId !== undefined) {
      if (typeof contentId !== "string" || contentId === "") {
        throw CoreError.invalid("task content filter is empty");
      }
      parseContentId(contentId);
    }
    if (kind !== undefined && (typeof kind !== "string" || !isTaskKind(kind))) {
      throw CoreError.invalid(`task kind ${String(kind)} is invalid`);
    }
    if (stateFilter !== undefined && (typeof stateFilter !== "string" || !isTaskState(stateFilter))) {
      throw CoreError.invalid(`task state ${String(stateFilter)} is invalid`);
    }
    return this.state()
      .agentTasks.filter(
        (row) =>
          (contentId === undefined || row.contentId === contentId) &&
          (kind === undefined || row.kind === kind) &&
          (stateFilter === undefined || row.state === stateFilter),
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs || compareDesc(a.id, b.id))
      .slice(0, MAX_AGENT_LIST_READS)
      .map((row) => ({ ...row }));
  }

  async getSummary(resourceId: string): Promise<Summary> {
    this.requireStore();
    parseResourceId(resourceId);
    const state = this.state();
    const summary = state.summaries.find((row) => row.resourceId === resourceId);
    if (!summary) throw CoreError.notFound(`summary ${resourceId}`);
    return this.summaryView(state, summary);
  }

  async listSummaries(input: ListSummariesInput): Promise<Summary[]> {
    this.requireStore();
    if (typeof input?.contentId !== "string" || input.contentId === "") {
      throw CoreError.invalid("summary content filter is empty");
    }
    parseContentId(input.contentId);
    const state = this.state();
    return state.summaries
      .filter((row) => row.contentId === input.contentId)
      .sort(
        (a, b) => b.version - a.version || compareDesc(a.resourceId, b.resourceId),
      )
      .slice(0, MAX_AGENT_LIST_READS)
      .map((row) => this.summaryView(state, row));
  }

  async listChatMessages(input: ListChatMessagesInput): Promise<ChatMessage[]> {
    this.requireStore();
    if (typeof input?.contentId !== "string" || input.contentId === "") {
      throw CoreError.invalid("chat content filter is empty");
    }
    parseContentId(input.contentId);
    const state = this.state();
    return state.chatMessages
      .filter((row) => row.contentId === input.contentId)
      .sort(
        (a, b) =>
          a.sequence - b.sequence || a.createdAtMs - b.createdAtMs || compareDesc(b.id, a.id),
      )
      .slice(0, MAX_AGENT_LIST_READS)
      .map((row) => this.chatMessageView(state, row));
  }

  async saveSummaryToNote(resourceId: string, confirmed: boolean): Promise<Note> {
    this.requireStore();
    if (confirmed !== true) throw CoreError.invalid("saving Agent output needs explicit confirmation");
    parseResourceId(resourceId);
    const summary = this.getSummaryFromState(this.state(), resourceId);
    const title = `Summary v${summary.version}`;
    let markdown = `## ${title}\n\n`;
    for (const claim of summary.claims) {
      markdown += `${claim.text}\n\n`;
      for (const citation of claim.citations) {
        markdown += `> ${citation.quote}\n`;
        if (citation.page !== null && citation.page > 0) markdown += `>\n> Page ${citation.page}\n`;
        markdown += "\n";
      }
    }
    markdown += `Generated by ${summary.agentId} · ${summary.modelId}`;
    if (summary.partial && summary.coverage !== "") markdown += `\n\n${summary.coverage}`;
    return this.createAgentOutputNote({
      contentId: summary.contentId,
      title,
      markdown,
      taskId: summary.taskId,
    });
  }

  async saveChatToNote(messageId: string, confirmed: boolean): Promise<Note> {
    this.requireStore();
    if (confirmed !== true) throw CoreError.invalid("saving Agent output needs explicit confirmation");
    parseMessageId(messageId);
    const state = this.state();
    const row = state.chatMessages.find((message) => message.id === messageId);
    if (!row) throw CoreError.notFound(`chat message ${messageId}`);
    if (row.role !== "assistant") throw CoreError.invalid("only an Agent reply can be saved");
    const message = this.chatMessageView(state, row);
    const item = this.findItem(state, message.contentId);
    const title = item.title === "" ? "Chat answer" : `Chat answer on ${item.title}`;
    let markdown = `${message.content}\n\n`;
    for (const citation of message.citations) {
      markdown += `> ${citation.quote}\n`;
      if (citation.page !== null && citation.page > 0) markdown += `>\n> Page ${citation.page}\n`;
      markdown += "\n";
    }
    markdown += `Generated by ${message.agentId} · ${message.modelId}`;
    if (item.title !== "") markdown += `\n\nFrom ${item.title}`;
    return this.createAgentOutputNote({
      contentId: message.contentId,
      title,
      markdown,
      taskId: message.taskId,
    });
  }

  private async createAgentOutputNote(input: {
    contentId: string;
    title: string;
    markdown: string;
    taskId: string;
  }): Promise<Note> {
    return this.enqueue(async () => {
      const now = this.clock();
      let saved: Note | null = null;
      await this.requireStore().transact((draft) => {
        this.findItem(draft, input.contentId);
        const task = this.findTaskRecord(draft, input.taskId);
        if (task.contentId !== input.contentId || task.state !== "succeeded") {
          throw CoreError.conflict("Agent output task is not a succeeded task for this item");
        }
        const record: Note = {
          id: newNoteId(),
          resourceId: newResourceId(),
          contentId: input.contentId,
          title: input.title,
          markdown: input.markdown,
          revision: 1,
          createdAtMs: now,
          updatedAtMs: now,
        };
        draft.notes.push(record);
        draft.noteRevisions.push({
          noteId: record.id,
          revision: 1,
          parentRevision: 0,
          title: input.title,
          markdown: input.markdown,
          origin: "human",
          taskId: input.taskId,
          createdAtMs: now,
        });
        saved = { ...record };
      });
      if (!saved) throw CoreError.store("Agent output note transaction produced no note");
      return saved;
    });
  }

  private getSummaryFromState(state: LibraryStateV1, resourceId: string): Summary {
    const row = state.summaries.find((summary) => summary.resourceId === resourceId);
    if (!row) throw CoreError.notFound(`summary ${resourceId}`);
    return this.summaryView(state, row);
  }

  private async reconcileTasksLocked(): Promise<AgentTask[]> {
    const pending = this.state().agentTasks.filter((row) => isTaskActive(row));
    if (pending.length === 0) return [];
    const now = this.clock();
    const interrupted: AgentTask[] = [];
    await this.requireStore().transact((draft) => {
      for (const task of draft.agentTasks) {
        if (!isTaskActive(task)) continue;
        task.state = "failed";
        task.errorCode = INTERRUPTED_ERROR_CODE;
        task.errorMessage = INTERRUPTED_ERROR_MESSAGE;
        task.completedAtMs = now;
        task.updatedAtMs = now;
        task.resultResourceId = "";
        interrupted.push({ ...task });
      }
    });
    return interrupted;
  }

  async reconcileTasks(): Promise<ReconcileTasksOutcome> {
    this.requireStore();
    return this.enqueue(async () => ({
      interrupted: await this.reconcileTasksLocked(),
    }));
  }

  async listSavedViews(): Promise<SavedView[]> {
    this.requireStore();
    return this.state().savedViews
      .map((view) => ({ ...view }))
      .sort((a, b) => {
        if ((a.pinnedAtMs !== null) !== (b.pinnedAtMs !== null)) {
          return a.pinnedAtMs !== null ? -1 : 1;
        }
        return b.updatedAtMs - a.updatedAtMs || compareDesc(a.id, b.id);
      })
      .slice(0, MAX_SAVED_VIEWS);
  }

  async saveSavedView(input: SaveSavedViewInput): Promise<SaveSavedViewOutcome> {
    this.requireStore();
    if (!input || typeof input !== "object") throw CoreError.invalid("saved view input is required");
    const id = input.id ?? "";
    if (typeof id !== "string") throw CoreError.invalid("saved view id must be a string");
    if (id !== "") parseSavedViewId(id);
    const name = normalizeViewName(input.name);
    const contentType = input.contentType ?? "";
    const readingState = input.readingState ?? "";
    const tagId = input.tagId ?? "";
    const sort = input.sort || "newest";
    if (typeof contentType !== "string" || (contentType !== "" && !VIEW_CONTENT_TYPES.has(contentType))) {
      throw CoreError.invalid(`saved view content type ${String(contentType)} is invalid`);
    }
    if (typeof readingState !== "string" || (readingState !== "" && !VIEW_READING_STATES.has(readingState))) {
      throw CoreError.invalid(`saved view reading state ${String(readingState)} is invalid`);
    }
    if (typeof tagId !== "string") throw CoreError.invalid("saved view tag id must be a string");
    if (tagId !== "") parseTagId(tagId);
    if (sort !== "newest" && sort !== "oldest") throw CoreError.invalid("saved view sort is invalid");
    return this.enqueue(async () => {
      const now = this.clock();
      let outcome: SaveSavedViewOutcome | null = null;
      await this.requireStore().transact((draft) => {
        const folded = foldSavedViewName(name);
        const byName = draft.savedViews.find((view) => foldSavedViewName(view.name) === folded);
        const existing = id !== ""
          ? draft.savedViews.find((view) => view.id === id)
          : byName;
        if (id !== "" && !existing) throw CoreError.notFound(`saved view ${id}`);
        if (byName && existing && byName.id !== existing.id) {
          throw CoreError.conflict(`saved view name ${name} is already used`);
        }
        if (tagId !== "") this.findTagRecord(draft, tagId);
        if (existing) {
          existing.name = name;
          existing.contentType = contentType;
          existing.readingState = readingState;
          existing.tagId = tagId;
          existing.sort = sort;
          existing.updatedAtMs = now;
          outcome = { view: { ...existing }, created: false };
        } else {
          const view: SavedView = {
            id: newSavedViewId(),
            name,
            contentType,
            readingState,
            tagId,
            sort,
            pinnedAtMs: null,
            createdAtMs: now,
            updatedAtMs: now,
          };
          draft.savedViews.push(view);
          outcome = { view: { ...view }, created: true };
        }
      });
      if (!outcome) throw CoreError.store("saveSavedView transaction produced no view");
      return outcome;
    });
  }

  async setSavedViewPinned(input: SetSavedViewPinnedInput): Promise<SavedView> {
    this.requireStore();
    if (!input || typeof input.pinned !== "boolean") throw CoreError.invalid("saved view pinned must be a boolean");
    parseSavedViewId(input.id);
    return this.enqueue(async () => {
      let pinned: SavedView | null = null;
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        const view = draft.savedViews.find((candidate) => candidate.id === input.id);
        if (!view) throw CoreError.notFound(`saved view ${input.id}`);
        if (input.pinned && view.pinnedAtMs === null) view.pinnedAtMs = now;
        if (!input.pinned) view.pinnedAtMs = null;
        view.updatedAtMs = now;
        pinned = { ...view };
      });
      if (!pinned) throw CoreError.store("pin transaction produced no view");
      return pinned;
    });
  }

  async deleteSavedView(input: DeleteSavedViewInput): Promise<void> {
    this.requireStore();
    parseSavedViewId(input.id);
    await this.enqueue(async () => {
      await this.requireStore().transact((draft) => {
        const index = draft.savedViews.findIndex((view) => view.id === input.id);
        if (index < 0) throw CoreError.notFound(`saved view ${input.id}`);
        draft.savedViews.splice(index, 1);
      });
    });
  }

  async listSettings(): Promise<SettingRecord[]> {
    this.requireStore();
    return this.state().settings.map((setting) => ({ ...setting }));
  }

  async putSetting(input: PutSettingInput): Promise<SettingRecord> {
    this.requireStore();
    if (!input || typeof input.key !== "string" || input.key.trim() === "") {
      throw CoreError.invalid("setting key is empty");
    }
    if (typeof input.value !== "string") throw CoreError.invalid("setting value must be a string");
    return this.enqueue(async () => {
      const now = this.clock();
      let saved: SettingRecord | null = null;
      await this.requireStore().transact((draft) => {
        const existing = draft.settings.find((setting) => setting.key === input.key);
        if (existing) {
          existing.value = input.value;
          existing.updatedAtMs = now;
          saved = { ...existing };
        } else {
          saved = { key: input.key, value: input.value, updatedAtMs: now };
          draft.settings.push(saved);
        }
      });
      if (!saved) throw CoreError.store("setting transaction produced no setting");
      return saved;
    });
  }

  async agentSettings(): Promise<AgentSettings> {
    this.requireStore();
    const values = new Map(this.state().settings.map((setting) => [setting.key, setting.value]));
    const agentFor = (kind: TaskKind): "pi" | "fx" => {
      const stored = values.get(AGENT_DEFAULT_SETTING_PREFIX + kind);
      return stored === "fx" ? "fx" : "pi";
    };
    return {
      acknowledged: values.get(AGENT_DISCLOSURE_SETTING) === AGENT_PROVIDER,
      provider: AGENT_PROVIDER,
      defaultSummarize: agentFor("summarize"),
      defaultChat: agentFor("chat"),
      defaultRelations: agentFor("discover_relations"),
    };
  }

  async acknowledgeAgentProvider(confirmed: boolean): Promise<AgentSettings> {
    if (confirmed !== true) {
      throw CoreError.invalid("provider disclosure needs explicit confirmation");
    }
    await this.putSetting({ key: AGENT_DISCLOSURE_SETTING, value: AGENT_PROVIDER });
    return this.agentSettings();
  }

  async setDefaultAgent(input: SetDefaultAgentInput): Promise<AgentSettings> {
    if (!input || !isTaskKind(input.kind)) throw CoreError.invalid("agent task kind is invalid");
    if (input.agentId !== "pi" && input.agentId !== "fx") throw CoreError.invalid("agent id is invalid");
    await this.putSetting({ key: AGENT_DEFAULT_SETTING_PREFIX + input.kind, value: input.agentId });
    return this.agentSettings();
  }
}

type TodaySlot = {
  item: ContentItemRecord;
  source: string;
  hidden: boolean;
};

class DuplicateSignal {
  readonly itemId: string;
  constructor(itemId: string) {
    this.itemId = itemId;
  }
}

function toAnchor(record: {
  versionId: string;
  blockId: string;
  startRune: number;
  endRune: number;
  quote: string;
  page: number | null;
}): CitationAnchor {
  return {
    versionId: record.versionId,
    blockId: record.blockId,
    startRune: record.startRune,
    endRune: record.endRune,
    quote: record.quote,
    page: record.page,
  };
}
