export type SourceKind = "html" | "pdf";

export type OpenReport = {
  dataDir: string;
  schemaVersion: number;
  generation: number;
  mode: "new" | "clean" | "recovered";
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
  latestVersionId?: string;
  latestOrdinal?: number;
  latestVersionState?: string;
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
  failed?: boolean;
  failureCode?: string;
  failureMessage?: string;
};

export type TextBlock = {
  id: string;
  versionId: string;
  ordinal: number;
  kind: "paragraph" | "heading" | "quote" | "code" | "list_item";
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
  readable?: boolean;
  latestVersionId?: string;
  latestOrdinal?: number;
  latestVersionState?: string;
  failureCode?: string;
  failureMessage?: string;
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

export type {
  Relation,
  RelationCitation,
  RelationStatus,
  RelationType,
  SavedView,
  ListItemsInput,
  SaveSavedViewInput,
  AgentSettings,
  AgentTask,
  Summary,
  ChatMessage,
  TaskKind,
  Tag,
  TagAssignment,
  TagDeleteProposal,
} from "../core/types";
export { explainFailure, isTagActive, LIBRARY_PAGE_SIZE, RELATION_TYPES } from "../core/types";
