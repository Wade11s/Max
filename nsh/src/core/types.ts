export class CoreError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = "CoreError";
    this.code = code;
  }
  static invalid(message: string): CoreError {
    return new CoreError("invalid", message);
  }
  static conflict(message: string): CoreError {
    return new CoreError("conflict", message);
  }
  static notFound(message: string): CoreError {
    return new CoreError("not_found", message);
  }
  static store(message: string): CoreError {
    return new CoreError("store", message);
  }
  static notImplemented(message: string): CoreError {
    return new CoreError("not_implemented", message);
  }
}

declare const brand: unique symbol;
export type Branded<T extends string, B extends string> = T & {
  readonly [brand]: B;
};

export type ContentId = Branded<string, "ContentId">;
export type VersionId = Branded<string, "VersionId">;
export type BlockId = Branded<string, "BlockId">;
export type ResourceId = Branded<string, "ResourceId">;
export type TaskId = Branded<string, "TaskId">;
export type EventId = Branded<string, "EventId">;
export type NoteId = Branded<string, "NoteId">;
export type TagId = Branded<string, "TagId">;
export type TagMergeId = Branded<string, "TagMergeId">;
export type TagAssignmentId = Branded<string, "TagAssignmentId">;
export type TagAuditId = Branded<string, "TagAuditId">;
export type RelationId = Branded<string, "RelationId">;
export type MessageId = Branded<string, "MessageId">;
export type SavedViewId = Branded<string, "SavedViewId">;

const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

export function newId(prefix: string): string {
  const bytes = new Uint8Array(26);
  const cryptoObject = (
    globalThis as unknown as {
      crypto?: { getRandomValues?: (array: Uint8Array) => void };
    }
  ).crypto;
  if (cryptoObject?.getRandomValues) {
    cryptoObject.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let id = prefix;
  for (const byte of bytes) {
    id += ID_ALPHABET[byte % ID_ALPHABET.length];
  }
  return id;
}

function parseBranded(value: string, prefix: string, name: string): string {
  if (!value.startsWith(prefix) || value.length <= prefix.length) {
    throw CoreError.invalid(`${name} must start with ${prefix}`);
  }
  return value;
}

export const parseContentId = (value: string): ContentId =>
  parseBranded(value, "ci_", "ContentId") as ContentId;
export const parseVersionId = (value: string): VersionId =>
  parseBranded(value, "cv_", "VersionId") as VersionId;
export const parseBlockId = (value: string): BlockId =>
  parseBranded(value, "tb_", "BlockId") as BlockId;
export const parseResourceId = (value: string): ResourceId =>
  parseBranded(value, "rs_", "ResourceId") as ResourceId;
export const parseTaskId = (value: string): TaskId =>
  parseBranded(value, "tk_", "TaskId") as TaskId;
export const parseEventId = (value: string): EventId =>
  parseBranded(value, "ev_", "EventId") as EventId;
export const parseNoteId = (value: string): NoteId =>
  parseBranded(value, "nt_", "NoteId") as NoteId;
export const parseTagId = (value: string): TagId =>
  parseBranded(value, "tg_", "TagId") as TagId;
export const parseTagMergeId = (value: string): TagMergeId =>
  parseBranded(value, "tm_", "TagMergeId") as TagMergeId;
export const parseTagAssignmentId = (value: string): TagAssignmentId =>
  parseBranded(value, "ta_", "TagAssignmentId") as TagAssignmentId;
export const parseTagAuditId = (value: string): TagAuditId =>
  parseBranded(value, "au_", "TagAuditId") as TagAuditId;
export const parseRelationId = (value: string): RelationId =>
  parseBranded(value, "rl_", "RelationId") as RelationId;
export const parseMessageId = (value: string): MessageId =>
  parseBranded(value, "msg_", "MessageId") as MessageId;
export const parseSavedViewId = (value: string): SavedViewId =>
  parseBranded(value, "sv_", "SavedViewId") as SavedViewId;
export const parseRecommendationId = (value: string): string =>
  parseBranded(value, "rc_", "RecommendationId");
export const parseTagDeleteProposalId = (value: string): string =>
  parseBranded(value, "dp_", "TagDeleteProposalId");

export const newContentId = (): ContentId => newId("ci_") as ContentId;
export const newVersionId = (): VersionId => newId("cv_") as VersionId;
export const newBlockId = (): BlockId => newId("tb_") as BlockId;
export const newResourceId = (): ResourceId => newId("rs_") as ResourceId;
export const newTaskId = (): TaskId => newId("tk_") as TaskId;
export const newEventId = (): EventId => newId("ev_") as EventId;
export const newNoteId = (): NoteId => newId("nt_") as NoteId;
export const newTagId = (): TagId => newId("tg_") as TagId;
export const newTagMergeId = (): TagMergeId => newId("tm_") as TagMergeId;
export const newTagAssignmentId = (): TagAssignmentId =>
  newId("ta_") as TagAssignmentId;
export const newTagAuditId = (): TagAuditId => newId("au_") as TagAuditId;
export const newRelationId = (): RelationId => newId("rl_") as RelationId;
export const newMessageId = (): MessageId => newId("msg_") as MessageId;
export const newSavedViewId = (): SavedViewId => newId("sv_") as SavedViewId;
export const newRecommendationId = (): string => newId("rc_");
export const newTagDeleteProposalId = (): string => newId("dp_");

export type RuneRange = { start: number; end: number };

export function newRuneRange(start: number, end: number): RuneRange {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0) {
    throw CoreError.invalid("range bounds must be non-negative integers");
  }
  if (end <= start) {
    throw CoreError.invalid("range end must be after its start");
  }
  return { start, end };
}

export function runeCount(text: string): number {
  return [...text].length;
}

export function runeArray(text: string): string[] {
  return [...text];
}

export function sliceRunes(text: string, start: number, end: number): string {
  return sliceRuneArray([...text], start, end);
}

export function sliceRuneArray(
  runes: readonly string[],
  start: number,
  end: number,
): string {
  if (!Array.isArray(runes)) {
    throw CoreError.invalid("runes must be an array");
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0) {
    throw CoreError.invalid(
      `range ${start}..${end} start must be a non-negative integer`,
    );
  }
  if (end < start) {
    throw CoreError.invalid(`range ${start}..${end} end is before its start`);
  }
  if (end > runes.length) {
    throw CoreError.invalid(
      `range ${start}..${end} is outside text length ${runes.length}`,
    );
  }
  return runes.slice(start, end).join("");
}

export const MAX_TAG_NAME_RUNES = 64;

// Canonical tag names are lowercased and whitespace-collapsed. The
// 64-rune cap counts Unicode scalar values after normalization.
export function normalizeTagName(raw: string): string {
  if (typeof raw !== "string") {
    throw CoreError.invalid("tag name must be a string");
  }
  const name = raw
    .toLowerCase()
    .trim()
    .split(/\s+/u)
    .filter((part) => part !== "")
    .join(" ");
  if (name === "") {
    throw CoreError.invalid("tag name is empty");
  }
  if (runeCount(name) > MAX_TAG_NAME_RUNES) {
    throw CoreError.invalid(
      `tag name exceeds ${MAX_TAG_NAME_RUNES} runes`,
    );
  }
  return name;
}

export type SourceKind = "html" | "pdf";

export function sourceMediaType(kind: SourceKind): string {
  return kind === "html" ? "text/html" : "application/pdf";
}

export type BlockKind = "paragraph" | "heading" | "quote" | "code" | "list_item";

export const BLOCK_KINDS: readonly BlockKind[] = [
  "paragraph",
  "heading",
  "quote",
  "code",
  "list_item",
];

export function isBlockKind(value: string): value is BlockKind {
  return (BLOCK_KINDS as readonly string[]).includes(value);
}

export type ContentItem = {
  id: string;
  title: string;
  author: string;
  source: string;
  canonicalUrl: string;
  contentType: string;
  currentVersionId: string;
  readingState: string;
  completionKind: string;
  progressBps: number;
  acquiredAtMs: number;
  updatedAtMs: number;
  lastOpenedAtMs: number | null;
  completedAtMs: number | null;
  archivedAtMs: number | null;
  shortlistedAtMs: number | null;
  triagedAtMs: number | null;
  plannedForMs: number | null;
};

// Hash fields are 64-hex on succeeded versions. A failed version
// may carry an empty hash (size 0) for a stage that never produced
// a blob; the offline converter preserves those verbatim.
export type VersionState = "pending" | "succeeded" | "failed";

export type ContentVersion = {
  id: string;
  contentId: string;
  ordinal: number;
  state: VersionState;
  originalHash: string;
  originalSize: number;
  originalMediaType: string;
  normalizedHash: string;
  normalizedSize: number;
  normalizedMediaType: string;
  parser: string;
  sanitizer: string;
  retrieval: string;
  aliases: string[];
  createdAtMs: number;
  finalizedAtMs: number | null;
  failureCode?: string;
  failureMessage?: string;
};

export type TextBlockRecord = {
  id: string;
  versionId: string;
  contentId: string;
  ordinal: number;
  kind: BlockKind;
  startRune: number;
  endRune: number;
  page: number | null;
  anchor: string;
};

export type Passage = {
  resourceId: string;
  // Set by the offline converter when merging legacy passages and
  // highlights into this one collection; absent on TS captures.
  kind?: string;
  contentId: string;
  versionId: string;
  blockId: string;
  quote: string;
  startRune: number;
  endRune: number;
  page: number | null;
  createdAtMs: number;
};

export type AgentCitation = {
  resourceId: string;
  taskId: string;
  // Summary provenance preserved by the offline converter, which
  // folds summaries and claims into each citation record. Absent
  // on citations saved through the slice 1 service.
  claimOrdinal?: number;
  ordinal?: number;
  summaryVersion?: number;
  agentId?: string;
  modelId?: string;
  language?: string;
  partial?: boolean;
  coverage?: string;
  contentId: string;
  versionId: string;
  blockId: string;
  quote: string;
  startRune: number;
  endRune: number;
  page: number | null;
  claimText: string;
  createdAtMs: number;
};

export type ReadingAction =
  | "open"
  | "progress"
  | "finish"
  | "reopen"
  | "archive"
  | "shortlist"
  | "plan"
  | "triage";

export type ReadingCommandInput = {
  itemId: string;
  action: ReadingAction;
  progressBps?: number;
  completionKind?: "read" | "skimmed";
  plannedForMs?: number | null;
  archived?: boolean;
  shortlisted?: boolean;
};

export type ReadingEvent = {
  id: string;
  contentId: string;
  kind: string;
  atMs: number;
  state: string;
  completionKind: string;
  progressBps: number;
  archived: boolean;
  shortlisted: boolean;
};

export type TodayOverride = {
  contentId: string;
  position: number;
  hiddenAtMs: number | null;
  updatedAtMs: number;
};

export type NoteRecord = {
  id: string;
  resourceId: string;
  contentId: string;
  title: string;
  markdown: string;
  revision: number;
  createdAtMs: number;
  updatedAtMs: number;
};

export type NoteRevision = {
  noteId: string;
  revision: number;
  parentRevision: number;
  title: string;
  markdown: string;
  origin: string;
  taskId: string;
  createdAtMs: number;
};

// A note link targets a resource. Anchor links (kind "passage" or
// "highlight") carry the full anchor fields below. Non-anchor
// links (for example kind "content_item", where resourceId is the
// item itself) carry empty contentId/versionId/blockId/quote and
// a zero range instead.
export type NoteLinkRecord = {
  noteId: string;
  resourceId: string;
  kind: string;
  contentId: string;
  versionId: string;
  blockId: string;
  quote: string;
  startRune: number;
  endRune: number;
  page: number | null;
  createdAtMs: number;
};

export type TagOrigin = "human" | "agent";

export type TagMergeRole = "" | "moved" | "duplicate";

export type TagAuditAction =
  | "create"
  | "rename"
  | "assign"
  | "unassign"
  | "merge"
  | "undo_merge"
  | "delete";

// Stored tag shape. `mergedInto` is "" while the tag is active and
// the target tag id once merged; `mergedAtMs` mirrors that (null
// while active). Renamed-away and merged-away names survive as
// aliases in `tagAliases`.
export type TagRecord = {
  id: string;
  name: string;
  origin: TagOrigin;
  taskId?: string;
  createdAtMs: number;
  mergedInto: string;
  mergedAtMs: number | null;
};

export type TagAliasRecord = {
  name: string;
  tagId: string;
  origin: TagOrigin;
  mergeId: string;
  originTagId: string;
  createdAtMs: number;
};

export type TagAssignmentRecord = {
  id: string;
  tagId: string;
  resourceId: string;
  origin: TagOrigin;
  reason: string;
  taskId: string;
  mergeId: string;
  mergeRole: TagMergeRole;
  createdAtMs: number;
};

export type TagMergeRecord = {
  id: string;
  sourceTagId: string;
  targetTagId: string;
  sourceName: string;
  targetName: string;
  requestedSourceName?: string;
  requestedTargetName?: string;
  origin: TagOrigin;
  taskId?: string;
  moved: number;
  duplicate: number;
  createdAtMs: number;
  undoneAtMs: number | null;
  supersededAtMs: number | null;
};

export type TagAuditRecord = {
  id: string;
  tagId: string;
  mergeId: string;
  action: TagAuditAction;
  origin: TagOrigin;
  before: string;
  after: string;
  createdAtMs: number;
};

export type Tag = TagRecord;
export type TagAlias = TagAliasRecord;
export type TagAssignment = TagAssignmentRecord;
export type TagMerge = TagMergeRecord;
export type TagAudit = TagAuditRecord;

export type CreateTagInput = {
  name: string;
  origin?: TagOrigin;
};

export type CreateTagOutcome = {
  tag: Tag;
  created: boolean;
};

export type RenameTagInput = {
  tagId: string;
  name: string;
  origin?: TagOrigin;
};

export type AssignTagInput = {
  tagId: string;
  resourceId: string;
  origin?: TagOrigin;
  reason?: string;
  taskId?: string;
};

export type AssignTagOutcome = {
  assignment: TagAssignment;
  created: boolean;
};

export type UnassignTagInput = {
  assignmentId: string;
  origin?: TagOrigin;
};

export type MergeTagsInput = {
  sourceTagId: string;
  targetTagId: string;
  origin?: TagOrigin;
};

export type MergeTagsOutcome = {
  merge: TagMerge;
  changed: boolean;
};

export type UndoTagMergeInput = {
  mergeId: string;
};

export type DeleteTagInput = {
  tagId: string;
  origin?: TagOrigin;
  confirmed?: boolean;
};

export type ListTagsInput = {
  includeMerged?: boolean;
};

export type ListTagAssignmentsInput = {
  tagId?: string;
  resourceId?: string;
};

export function isTagActive(tag: TagRecord): boolean {
  return tag.mergedInto === "";
}

export const RELATION_TYPES = ["related", "extends", "contradicts"] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

export const RELATION_STATUSES = [
  "suggested",
  "pinned",
  "dismissed",
] as const;
export type RelationStatus = (typeof RELATION_STATUSES)[number];

export type RelationOrigin = "human" | "agent";

export type RelationEvidenceSide = "from" | "to";

export const MAX_RELATION_EVIDENCE_PER_SIDE = 3;

export function isRelationType(value: string): value is RelationType {
  return (RELATION_TYPES as readonly string[]).includes(value);
}

export function isRelationStatus(value: string): value is RelationStatus {
  return (RELATION_STATUSES as readonly string[]).includes(value);
}

// Stored relation shape. The directed key is (fromResourceId,
// toResourceId, relationType, fromVersionId, toVersionId) and is
// never sorted or collapsed: the reverse direction is a different
// key. Version ids are "" when the suggestion is not scoped to a
// version on that side. `evidence` is the free-text evidence (the
// legacy SuggestRelation text); when structured citations are
// supplied without it, the service derives it from the first
// citation on each side. Converted legacy rows may carry no
// citations at all.
export type RelationRecord = {
  id: string;
  fromResourceId: string;
  toResourceId: string;
  relationType: RelationType;
  fromVersionId: string;
  toVersionId: string;
  rationale: string;
  evidence: string;
  origin: RelationOrigin;
  status: RelationStatus;
  taskId: string;
  createdAtMs: number;
  updatedAtMs: number;
};

export type RelationCitationRecord = {
  relationId: string;
  side: RelationEvidenceSide;
  ordinal: number;
  versionId: string;
  blockId: string;
  quote: string;
  startRune: number;
  endRune: number;
  page: number | null;
};

export type RelationDismissalRecord = {
  fromResourceId: string;
  toResourceId: string;
  relationType: RelationType;
  fromVersionId: string;
  toVersionId: string;
  dismissedAtMs: number;
};

export type Relation = RelationRecord;
export type RelationCitation = RelationCitationRecord;
export type RelationDismissal = RelationDismissalRecord;

export type RelationCitationInput = {
  side: RelationEvidenceSide;
  versionId: string;
  blockId: string;
  quote: string;
  startRune: number;
  endRune: number;
  page?: number | null;
};

export type SuggestRelationInput = {
  fromResourceId: string;
  toResourceId: string;
  relationType: RelationType;
  fromVersionId?: string;
  toVersionId?: string;
  rationale: string;
  evidence?: string;
  citations?: RelationCitationInput[];
  origin?: RelationOrigin;
  taskId?: string;
};

export type SuggestRelationOutcome = {
  relation: Relation;
  created: boolean;
};

export type PinRelationInput = {
  relationId: string;
};

export type DismissRelationInput = {
  relationId: string;
};

export type ListRelationsInput = {
  resourceId: string;
};

export type ListRelationCitationsInput = {
  relationId: string;
};

export type ListRelationDismissalsInput = {
  resourceId: string;
};

export const TASK_KINDS = ["summarize", "chat", "discover_relations"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const TASK_STATES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type TaskState = (typeof TASK_STATES)[number];

export type ChatRole = "user" | "assistant";

export function isTaskKind(value: string): value is TaskKind {
  return (TASK_KINDS as readonly string[]).includes(value);
}

export function isTaskState(value: string): value is TaskState {
  return (TASK_STATES as readonly string[]).includes(value);
}

export function isTaskActive(task: { state: TaskState }): boolean {
  return task.state === "queued" || task.state === "running";
}

// Stored agent task shape. `parentTaskId` is "" for a first submission
// and the previous task with the same idempotency key for a retry or a
// regeneration. `resultResourceId` is "" until the task succeeds; for a
// summarize task it is the summary resource id, for a chat task the
// assistant message id. `firstResultAtMs` is the wall-clock time of the
// first streamed delta, not an elapsed duration.
export type AgentTaskRecord = {
  id: string;
  kind: TaskKind;
  state: TaskState;
  agentId: string;
  provider: string;
  modelId: string;
  language: string;
  idempotencyKey: string;
  contentId: string;
  parentTaskId: string;
  resultResourceId: string;
  attempts: number;
  errorCode: string;
  errorMessage: string;
  createdAtMs: number;
  updatedAtMs: number;
  startedAtMs: number | null;
  firstResultAtMs: number | null;
  completedAtMs: number | null;
};

export type SummaryRecord = {
  resourceId: string;
  contentId: string;
  taskId: string;
  version: number;
  agentId: string;
  modelId: string;
  language: string;
  partial: boolean;
  coverage: string;
  createdAtMs: number;
};

export type SummaryClaimRecord = {
  summaryResourceId: string;
  ordinal: number;
  text: string;
};

// Stored citation rows reuse the CitationAnchor field shape, the same
// flat-anchor idiom as relation citations and passages.
export type SummaryCitationRecord = {
  summaryResourceId: string;
  claimOrdinal: number;
  ordinal: number;
  versionId: string;
  blockId: string;
  quote: string;
  startRune: number;
  endRune: number;
  page: number | null;
};

export type ChatMessageRecord = {
  id: string;
  contentId: string;
  taskId: string;
  role: ChatRole;
  content: string;
  agentId: string;
  modelId: string;
  language: string;
  sequence: number;
  createdAtMs: number;
};

export type ChatCitationRecord = {
  messageId: string;
  ordinal: number;
  versionId: string;
  blockId: string;
  quote: string;
  startRune: number;
  endRune: number;
  page: number | null;
};

// Boundary DTOs; service methods return copies, never draft references.
export type ReadingRecommendationRecord = {
  id: string;
  contentId: string;
  taskId: string;
  reason: string;
  status: "suggested" | "dismissed";
  createdAtMs: number;
  dismissedAtMs: number | null;
};

export type TagDeleteProposalRecord = {
  id: string;
  taskId: string;
  tagId: string;
  tagName: string;
  requestedName?: string;
  reason: string;
  createdAtMs: number;
  resolvedAtMs: number | null;
};

export type ReadingRecommendation = ReadingRecommendationRecord;
export type TagDeleteProposal = TagDeleteProposalRecord;
export type AgentTask = AgentTaskRecord;
export type SummaryClaim = SummaryClaimRecord & { citations: CitationAnchor[] };
export type Summary = SummaryRecord & { claims: SummaryClaim[] };
export type ChatMessage = ChatMessageRecord & { citations: CitationAnchor[] };

export type SubmitTaskInput = {
  kind: TaskKind;
  agentId: string;
  provider: string;
  modelId: string;
  language: string;
  idempotencyKey: string;
  contentId: string;
  question?: string;
};

export type RegenerateTaskInput = SubmitTaskInput;

export type SubmitTaskOutcome = {
  task: AgentTask;
  created: boolean;
};

export type StartTaskInput = {
  taskId: string;
};

export type StreamTaskTextInput = {
  taskId: string;
  text: string;
};

export type CancelTaskInput = {
  taskId: string;
};

export type FailTaskInput = {
  taskId: string;
  errorCode: string;
  errorMessage: string;
};

export type AgentCitationInputAnchor = {
  versionId: string;
  blockId: string;
  startRune: number;
  endRune: number;
  quote: string;
  page?: number | null;
};

export type SummaryClaimInput = {
  text: string;
  citations: AgentCitationInputAnchor[];
};

export type CompleteSummaryTaskInput = {
  taskId: string;
  claims: SummaryClaimInput[];
  partial?: boolean;
  coverage?: string;
};

export type CompleteSummaryTaskOutcome = {
  task: AgentTask;
  summary: Summary;
};

export type CompleteChatTaskInput = {
  taskId: string;
  content: string;
  citations?: AgentCitationInputAnchor[];
};

export type CompleteChatTaskOutcome = {
  task: AgentTask;
  message: ChatMessage;
};

export type RelationProposalInput = {
  targetId: string;
  relationType: RelationType;
  rationale: string;
  fromVersionId?: string;
  toVersionId?: string;
  citations: RelationCitationInput[];
};

export const MAX_RELATION_PROPOSALS = 5;
export const MAX_RELATION_RECOMMENDATIONS = 4;
export const MAX_AGENT_TAG_OPERATIONS = 8;
export const MAX_TAG_OPERATION_REASON_RUNES = 300;
export const MAX_RECOMMENDATION_REASON_RUNES = 300;

export type RelationRecommendationInput = {
  targetId: string;
  reason: string;
};

// One Agent Tag operation after the raw JSON `op` is parsed at the agent
// boundary. `delete-proposal` only records a proposal for the user to
// confirm; it never deletes a Tag.
export type AgentTagOperation =
  | { kind: "create"; name: string; reason: string }
  | { kind: "assign"; name: string; resourceId: string; reason: string }
  | { kind: "merge"; source: string; target: string; reason: string }
  | { kind: "delete-proposal"; name: string; reason: string };

export type TagOperationOutcome = {
  kind: AgentTagOperation["kind"];
  changed: boolean;
  tag?: Tag;
  assignment?: TagAssignment;
  merge?: TagMerge;
  proposal?: TagDeleteProposalRecord;
};

export type CompleteRelationsTaskInput = {
  taskId: string;
  proposals: RelationProposalInput[];
  recommendations?: RelationRecommendationInput[];
  tagOperations?: AgentTagOperation[];
};

export type CompleteRelationsTaskOutcome = {
  task: AgentTask;
  relations: Relation[];
  recommendations: ReadingRecommendationRecord[];
  tagOperations: TagOperationOutcome[];
};

export type ListTagDeleteProposalsInput = {
  openOnly?: boolean;
};

export type ConfirmTagDeleteProposalInput = {
  proposalId: string;
};

export type ListTasksInput = {
  contentId?: string;
  kind?: TaskKind;
  state?: TaskState;
};

export type ListSummariesInput = {
  contentId: string;
};

export type ListChatMessagesInput = {
  contentId: string;
};

export type ReconcileTasksOutcome = {
  interrupted: AgentTask[];
};

export type ViewSort = "newest" | "oldest";
export type SavedView = {
  id: SavedViewId;
  name: string;
  contentType: string;
  readingState: string;
  tagId: string;
  sort: ViewSort;
  pinnedAtMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
};
export type SettingRecord = {
  key: string;
  value: string;
  updatedAtMs: number;
};
export type SaveSavedViewInput = {
  id?: string;
  name: string;
  contentType?: string;
  readingState?: string;
  tagId?: string;
  sort?: string;
};
// Legacy Library shows one page of 30 items at a time. `offset` counts
// into the filtered, sorted list, so any filter or sort change re-pages
// from the first page.
export const LIBRARY_PAGE_SIZE = 30;
export type ListItemsInput = {
  savedViewId?: string;
  contentType?: string;
  readingState?: string;
  tagId?: string;
  sort?: string;
  offset?: number;
  // Read-only Inbox projection. Undefined preserves the Library query.
  triaged?: boolean;
  // Ephemeral metadata search: matched against title, author, source,
  // and canonical URL. Never persisted and never part of a saved view.
  query?: string;
};
export type SaveSavedViewOutcome = { view: SavedView; created: boolean };
export type SetSavedViewPinnedInput = { id: string; pinned: boolean };
export type DeleteSavedViewInput = { id: string };
export type PutSettingInput = { key: string; value: string };
export type AgentSettings = {
  acknowledged: boolean;
  provider: string;
  defaultSummarize: "pi" | "fx";
  defaultChat: "pi" | "fx";
  defaultRelations: "pi" | "fx";
};
export type SetDefaultAgentInput = { kind: TaskKind; agentId: string };
export const AGENT_PROVIDER = "magpie";
export const AGENT_DISCLOSURE_SETTING = "agent.provider.disclosure";
export const AGENT_DEFAULT_SETTING_PREFIX = "agent.default.";
export const MAX_SAVED_VIEW_NAME_RUNES = 60;
export const VIEW_CONTENT_TYPES = new Set(["blog", "x_post", "tech_report", "paper"]);
export const VIEW_READING_STATES = new Set(["unread", "reading", "finished"]);
export function foldSavedViewName(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}
export function normalizeViewName(raw: string): string {
  if (typeof raw !== "string") throw CoreError.invalid("saved view name must be a string");
  const name = raw.trim().split(/\s+/u).filter(Boolean).join(" ");
  if (name === "") throw CoreError.invalid("saved view name is empty");
  if (runeCount(name) > MAX_SAVED_VIEW_NAME_RUNES) {
    throw CoreError.invalid(`saved view name exceeds ${MAX_SAVED_VIEW_NAME_RUNES} runes`);
  }
  return name;
}

export type LibraryStateV1 = {
  schemaVersion: 1;
  generation: number;
  items: ContentItem[];
  versions: ContentVersion[];
  blocks: TextBlockRecord[];
  passages: Passage[];
  agentCitations: AgentCitation[];
  readingEvents: ReadingEvent[];
  todayOverrides: TodayOverride[];
  notes: NoteRecord[];
  noteRevisions: NoteRevision[];
  noteLinks: NoteLinkRecord[];
  tags: TagRecord[];
  tagAliases: TagAliasRecord[];
  tagAssignments: TagAssignmentRecord[];
  tagMerges: TagMergeRecord[];
  tagAuditRows: TagAuditRecord[];
  relations: RelationRecord[];
  relationCitations: RelationCitationRecord[];
  relationDismissals: RelationDismissalRecord[];
  agentTasks: AgentTaskRecord[];
  readingRecommendations?: ReadingRecommendationRecord[];
  tagDeleteProposals?: TagDeleteProposalRecord[];
  summaries: SummaryRecord[];
  summaryClaims: SummaryClaimRecord[];
  summaryCitations: SummaryCitationRecord[];
  chatMessages: ChatMessageRecord[];
  chatCitations: ChatCitationRecord[];
  savedViews: SavedView[];
  settings: SettingRecord[];
};

export function emptyLibraryState(): LibraryStateV1 {
  return {
    schemaVersion: 1,
    generation: 0,
    items: [],
    versions: [],
    blocks: [],
    passages: [],
    agentCitations: [],
    readingEvents: [],
    todayOverrides: [],
    notes: [],
    noteRevisions: [],
    noteLinks: [],
    tags: [],
    tagAliases: [],
    tagAssignments: [],
    tagMerges: [],
    tagAuditRows: [],
    relations: [],
    relationCitations: [],
    relationDismissals: [],
    agentTasks: [],
    readingRecommendations: [],
    tagDeleteProposals: [],
    summaries: [],
    summaryClaims: [],
    summaryCitations: [],
    chatMessages: [],
    chatCitations: [],
    savedViews: [],
    settings: [],
  };
}

// Boundary DTOs. Field-for-field mirrors of src/api/types.ts so the
// service can return them where the TSX shell expects them.

export type OpenMode = "new" | "clean" | "recovered";

export type OpenReport = {
  dataDir: string;
  schemaVersion: number;
  generation: number;
  mode: OpenMode;
  integrity: string;
  foreignKeysClean: boolean;
  recoveryGeneration: number | null;
  durability: "rename-only";
};

export type ItemSummary = {
  id: string;
  title: string;
  canonicalUrl: string;
  contentType: string;
  currentVersionId: string;
  updatedAtMs: number;
  readingState?: string;
  completionKind?: string;
  progressBps?: number;
  acquiredAtMs?: number;
  lastOpenedAtMs?: number | null;
  completedAtMs?: number | null;
  archivedAtMs?: number | null;
  shortlistedAtMs?: number | null;
  triagedAtMs?: number | null;
  plannedForMs?: number | null;
  normalizedSize?: number;
  // The newest attempt; a failed newest attempt leaves currentVersionId on
  // the last succeeded version and surfaces its failure here.
  latestVersionId?: string;
  latestOrdinal?: number;
  latestVersionState?: VersionState;
  failureCode?: string;
  failureMessage?: string;
};

export type CaptureOutcome = {
  item: ItemSummary;
  versionId: string;
  ordinal: number;
  duplicate: boolean;
  normalizedHash: string;
  normalizedChars: number;
  invalidations: string[];
  // The attempt failed; versionId names the failed attempt (or the readable
  // version for a duplicate) and normalized text is empty.
  failed?: boolean;
  failureCode?: string;
  failureMessage?: string;
};

export type TextBlock = {
  id: string;
  versionId: string;
  ordinal: number;
  kind: BlockKind;
  text: string;
  startRune: number;
  endRune: number;
  page: number | null;
  anchor: string;
};

export type CitationAnchor = {
  versionId: string;
  blockId: string;
  startRune: number;
  endRune: number;
  quote: string;
  page: number | null;
};

export type ReaderSnapshot = {
  item: ItemSummary;
  versionId: string;
  ordinal: number;
  normalizedHash: string;
  blocks: TextBlock[];
  passages: CitationAnchor[];
  agentCitations: CitationAnchor[];
  hasMoreBlocks: boolean;
  totalBlocks: number;
  // `versionId`/`ordinal`/`normalizedHash` name the readable
  // (succeeded current) version when one exists, else the newest
  // failed attempt with an empty hash and no blocks. The newest
  // attempt is reported separately so a failed retry never hides
  // behind, or replaces, the readable version.
  readable?: boolean;
  latestVersionId?: string;
  latestOrdinal?: number;
  latestVersionState?: VersionState;
  failureCode?: string;
  failureMessage?: string;
};

// Human-readable explanation for a capture failure code. The raw
// `failureMessage` from the fetch or extraction stage stays
// available beside the code; this sentence is what a person reads
// first.
export function explainFailure(code: string, message?: string): string {
  const detail = (message ?? "").trim();
  const withDetail = (sentence: string): string =>
    detail === "" || detail === sentence ? sentence : `${sentence} ${detail}`;
  switch (code) {
    case "not_found":
      return withDetail("This link could not be found. It may have been deleted or moved.");
    case "restricted":
      return withDetail("The source restricts access to this page, so its text could not be read.");
    case "missing_body":
      return withDetail("No article body was found on this page.");
    case "rate_limited":
      return withDetail("The source is rate limiting requests right now.");
    case "http_error":
    case "http_status":
      return withDetail("The source answered with an error.");
    case "timeout":
      return withDetail("Fetching this page timed out.");
    case "fetch_failed":
    case "network_error":
    case "read_failed":
      return withDetail("This page could not be fetched.");
    case "too_many_redirects":
      return withDetail("This page redirected too many times.");
    case "too_large":
      return withDetail("This source is too large to capture.");
    case "pdf_empty":
    case "pdf_no_text":
    case "pdf_failed":
    case "pdf_encrypted":
    case "too_many_pages":
      return withDetail("The PDF text could not be extracted. It may be scanned or protected.");
    default:
      return detail === "" ? "Capture failed." : detail;
  }
}

export type SelectionInput = {
  itemId: string;
  versionId: string;
  blockId: string;
  startRune: number;
  endRune: number;
};

export type AgentCitationInput = SelectionInput & {
  claimText: string;
};

export type SelectionOutcome = {
  resourceId: string;
  anchor: CitationAnchor;
  revision: number;
  invalidations: string[];
};

export type TodayEntry = {
  item: ItemSummary;
  source: string;
  reason: string;
  recommendationId: string | null;
};

export type TodaySnapshot = {
  entries: TodayEntry[];
  hidden: TodayEntry[];
  recommendations: TodayEntry[];
  totalMinutes: number;
  staleDays: number;
};

export type TimelineDay = {
  dayMs: number;
  saved: number;
  remaining: number;
  entries: ItemSummary[];
};

export type TimelineWeek = {
  startMs: number;
  saved: number;
  remaining: number;
  days: TimelineDay[];
};

export type TimelineSnapshot = {
  mode: "acquisition" | "completion";
  fromMs: number;
  toMs: number;
  weeks: TimelineWeek[];
  history: { item: ItemSummary; completion: string; atMs: number }[];
  nextCursor: string | null;
};

export type InsightWeek = {
  startMs: number;
  saved: number;
  read: number;
  skimmed: number;
};

export type InsightsSnapshot = {
  nowMs: number;
  weeks: InsightWeek[];
  ages: number[];
};

export type Note = {
  id: string;
  resourceId: string;
  contentId: string;
  title: string;
  markdown: string;
  revision: number;
  createdAtMs: number;
  updatedAtMs: number;
};

export type NoteLink = {
  noteId: string;
  resourceId: string;
  kind: string;
  contentId: string;
  versionId: string;
  blockId: string;
  quote: string;
  startRune: number;
  endRune: number;
  page: number | null;
  createdAtMs: number;
};

export type NotesSnapshot = {
  notes: Note[];
  links: NoteLink[];
  hasMoreNotes: boolean;
  hasMoreLinks: boolean;
};

export type NoteListItem = Note & {
  contentTitle: string;
  sourceUrl: string;
};

export type NotesOverview = {
  notes: NoteListItem[];
  hasMore: boolean;
};

export type SaveNoteInput = {
  noteId?: string | null;
  contentId: string;
  title: string;
  markdown: string;
  expectedRevision?: number | null;
};

export type LinkNoteInput = SelectionInput & {
  noteId: string;
};

export type Paragraph = {
  text: string;
  page: number | null;
  kind: BlockKind;
};

export type Document = {
  sourceKind: SourceKind;
  contentType: string;
  title: string;
  author: string;
  source: string;
  parser: string;
  sanitizer: string;
  retrieval: string;
  text: string;
  paragraphs: Paragraph[];
};

export type BlobRef = {
  hash: string;
  size: number;
  mediaType: string;
};

export function nowMs(): number {
  return Date.now();
}

export function rfc3339(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    throw CoreError.invalid(`timestamp ${ms} is out of range`);
  }
  return date.toISOString();
}
