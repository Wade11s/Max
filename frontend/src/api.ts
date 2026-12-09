import type {
  AgentSettings,
  AgentState,
  AgentTask,
  Assignment,
  CaptureResult,
  Item,
  InsightsView,
  ItemPage,
  MergeResult,
  Note,
  NoteEditResult,
  NoteFromSelection,
  NotePage,
  NoteRevisionPage,
  ReaderPage,
  Relation,
  ReviewView,
  SavedView,
  SavedViewResult,
  Selection,
  SelectionList,
  Tag,
  TagDeleteProposal,
  TagMerge,
  TimelineView,
  TodayView,
} from "./mygo";
import { AgentService, ReadingService, ReaderService } from "./mygo";

export type ChatSelection = {
  blockId: string;
  quote: string;
  start: number;
  end: number;
};

export const api = {
  inbox(cursor = ""): Promise<ItemPage> {
    return ReaderService.listInbox(cursor);
  },
  library(cursor = "", contentType = "", readingState = "", tagID = "", sort = ""): Promise<ItemPage> {
    return ReadingService.listLibrary(cursor, contentType, readingState, tagID, sort);
  },
  read(id: string, cursor = ""): Promise<ReaderPage> {
    return ReaderService.readItem(id, cursor);
  },
  captureURL(url: string, contentType: string): Promise<CaptureResult> {
    return ReaderService.captureURL(url, contentType);
  },
  importPDF(contentType: string): Promise<CaptureResult> {
    return ReaderService.importPDF(contentType);
  },
  retry(id: string) {
    return ReaderService.retryExtraction(id);
  },
  today(): Promise<TodayView> {
    return ReadingService.today();
  },
  insights(): Promise<InsightsView> {
    return ReadingService.insights();
  },
  review(): Promise<ReviewView> {
    return ReadingService.review();
  },
  setStaleDays(days: number): Promise<ReviewView> {
    return ReadingService.setStaleDays(days);
  },
  moveToday(id: string, delta: number): Promise<TodayView> {
    return ReadingService.moveTodayItem(id, delta);
  },
  hideToday(id: string): Promise<TodayView> {
    return ReadingService.hideTodayItem(id);
  },
  unhideToday(id: string): Promise<TodayView> {
    return ReadingService.unhideTodayItem(id);
  },
  timeline(mode: string, weeks: number, cursor = ""): Promise<TimelineView> {
    return ReadingService.timeline(mode, weeks, cursor);
  },
  open(id: string): Promise<Item> {
    return ReadingService.openItem(id);
  },
  progress(id: string, bps: number): Promise<Item> {
    return ReadingService.recordProgress(id, bps);
  },
  finish(id: string, kind: "read" | "skimmed"): Promise<Item> {
    return ReadingService.finishReading(id, kind);
  },
  reopen(id: string): Promise<Item> {
    return ReadingService.reopenItem(id);
  },
  archive(id: string, archived: boolean): Promise<Item> {
    return ReadingService.archiveItem(id, archived);
  },
  shortlist(id: string, shortlisted: boolean): Promise<Item> {
    return ReadingService.shortlistItem(id, shortlisted);
  },
  notes(contentID = "", cursor = ""): Promise<NotePage> {
    return ReadingService.listNotes(contentID, cursor);
  },
  createNote(contentID: string, title: string, markdown: string): Promise<Note> {
    return ReadingService.createNote(contentID, title, markdown);
  },
  editNote(noteID: string, expected: number, title: string, markdown: string): Promise<NoteEditResult> {
    return ReadingService.editNote(noteID, expected, title, markdown);
  },
  noteRevisions(noteID: string, cursor = ""): Promise<NoteRevisionPage> {
    return ReadingService.listNoteRevisions(noteID, cursor);
  },
  savePassage(
    contentID: string,
    versionID: string,
    blockID: string,
    quote: string,
    start: number,
    end: number,
  ): Promise<Selection> {
    return ReadingService.savePassage(contentID, versionID, blockID, quote, start, end);
  },
  saveHighlight(
    contentID: string,
    versionID: string,
    blockID: string,
    quote: string,
    start: number,
    end: number,
  ): Promise<Selection> {
    return ReadingService.saveHighlight(contentID, versionID, blockID, quote, start, end);
  },
  noteFromSelection(
    contentID: string,
    versionID: string,
    blockID: string,
    quote: string,
    title: string,
    markdown: string,
    start: number,
    end: number,
  ): Promise<NoteFromSelection> {
    return ReadingService.createNoteFromSelection(
      contentID,
      versionID,
      blockID,
      quote,
      title,
      markdown,
      start,
      end,
    );
  },
  selections(contentID: string): Promise<SelectionList> {
    return ReadingService.listSelections(contentID);
  },
  relations(contentID: string): Promise<Relation[]> {
    return ReadingService.listRelations(contentID);
  },
  item(id: string): Promise<Item> {
    return ReaderService.getItem(id);
  },
  createRelation(
    fromID: string,
    toID: string,
    type: string,
    rationale: string,
    evidence: string,
  ): Promise<Relation> {
    return ReadingService.createRelation(fromID, toID, type, rationale, evidence);
  },
  pinRelation(id: string): Promise<boolean> {
    return ReadingService.pinRelation(id);
  },
  dismissRelation(id: string): Promise<boolean> {
    return ReadingService.dismissRelation(id);
  },
  dismissRecommendation(id: string): Promise<boolean> {
    return ReadingService.dismissRecommendation(id);
  },
  tags(): Promise<Tag[]> {
    return ReadingService.listTags();
  },
  createTag(name: string): Promise<Tag> {
    return ReadingService.createTag(name);
  },
  renameTag(id: string, name: string): Promise<Tag> {
    return ReadingService.renameTag(id, name);
  },
  assignTag(tagID: string, resourceID: string): Promise<Assignment> {
    return ReadingService.assignTag(tagID, resourceID);
  },
  unassignTag(assignmentID: string): Promise<boolean> {
    return ReadingService.unassignTag(assignmentID);
  },
  assignments(resourceID: string): Promise<Assignment[]> {
    return ReadingService.listTagAssignments(resourceID);
  },
  mergeTags(source: string, target: string): Promise<MergeResult> {
    return ReadingService.mergeTags(source, target);
  },
  undoMerge(mergeID: string): Promise<TagMerge> {
    return ReadingService.undoMerge(mergeID);
  },
  deleteTag(id: string, confirmed: boolean): Promise<boolean> {
    return ReadingService.deleteTag(id, confirmed);
  },
  pinTag(id: string, pinned: boolean): Promise<Tag[]> {
    return ReadingService.pinTag(id, pinned);
  },
  tagMerges(): Promise<TagMerge[]> {
    return ReadingService.listTagMerges();
  },
  tagDeleteProposals(): Promise<TagDeleteProposal[]> {
    return ReadingService.listTagDeleteProposals(false);
  },
  confirmTagDelete(proposalID: string, confirmed = true): Promise<boolean> {
    return ReadingService.confirmTagDelete(proposalID, confirmed);
  },
  savedViews(): Promise<SavedView[]> {
    return ReadingService.listSavedViews();
  },
  saveSavedView(
    id: string,
    name: string,
    contentType: string,
    readingState: string,
    tagID: string,
    sort: string,
  ): Promise<SavedViewResult> {
    return ReadingService.saveSavedView(id, name, contentType, readingState, tagID, sort);
  },
  pinSavedView(id: string, pinned: boolean): Promise<SavedView> {
    return ReadingService.pinSavedView(id, pinned);
  },
  deleteSavedView(id: string): Promise<boolean> {
    return ReadingService.deleteSavedView(id);
  },
  agentState(id: string): Promise<AgentState> {
    return AgentService.state(id);
  },
  acknowledgeAgent(confirmed = true): Promise<AgentSettings> {
    return AgentService.acknowledgeProvider(confirmed);
  },
  setAgentDefault(kind: string, agentID: string): Promise<AgentSettings> {
    return AgentService.setDefaultAgent(kind, agentID);
  },
  submitSummary(id: string, regenerate: boolean, language: string): Promise<AgentTask> {
    return AgentService.submitSummary(id, regenerate, language);
  },
  submitRelations(id: string, language: string): Promise<AgentTask> {
    return AgentService.submitRelations(id, language);
  },
  submitChat(
    id: string,
    question: string,
    selection: ChatSelection | null,
    language: string,
  ): Promise<AgentTask> {
    return AgentService.submitChat(
      id,
      question,
      selection?.blockId ?? "",
      selection?.quote ?? "",
      selection?.start ?? 0,
      selection?.end ?? 0,
      language,
    );
  },
  cancelAgentTask(taskID: string): Promise<AgentTask> {
    return AgentService.cancelTask(taskID);
  },
  saveSummaryNote(resource: string, confirmed = true) {
    return AgentService.saveSummaryNote(resource, confirmed);
  },
  saveChatNote(messageID: string, confirmed = true) {
    return AgentService.saveChatNote(messageID, confirmed);
  },
};
