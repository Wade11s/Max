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

export const newContentId = (): ContentId => newId("ci_") as ContentId;
export const newVersionId = (): VersionId => newId("cv_") as VersionId;
export const newBlockId = (): BlockId => newId("tb_") as BlockId;
export const newResourceId = (): ResourceId => newId("rs_") as ResourceId;
export const newTaskId = (): TaskId => newId("tk_") as TaskId;
export const newEventId = (): EventId => newId("ev_") as EventId;
export const newNoteId = (): NoteId => newId("nt_") as NoteId;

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
};

export type CaptureOutcome = {
  item: ItemSummary;
  versionId: string;
  ordinal: number;
  duplicate: boolean;
  normalizedHash: string;
  normalizedChars: number;
  invalidations: string[];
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
};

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
