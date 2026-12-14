// Generation layout: current.json pointer, generations/<8-digit>/state.json,
// blobs/sha256/<2>/<62>. Writes are rename-only, with no fsync.

import {
  exists,
  mkdir,
  readFile,
  readdir,
  rename,
  rmdir,
  unlink,
  writeFile,
} from "fs/promises";
import { sha256Hex } from "./hash";
import {
  BLOCK_KINDS,
  CoreError,
  emptyLibraryState,
  foldSavedViewName,
  isBlockKind,
  isRelationStatus,
  isRelationType,
  isTaskKind,
  isTaskState,
  MAX_RELATION_EVIDENCE_PER_SIDE,
  normalizeTagName,
  normalizeViewName,
  runeCount,
  VIEW_CONTENT_TYPES,
  VIEW_READING_STATES,
  type BlobRef,
  type LibraryStateV1,
  type OpenMode,
} from "./types";

export const SCHEMA_VERSION = 1;
export const STORE_DURABILITY = "rename-only" as const;
export const GENERATION_RETENTION = 2;

export type GenerationStoreOpenInfo = {
  mode: OpenMode;
  generation: number;
  recoveryGeneration: number | null;
  pointedGeneration: number | null;
};

const generationDirName = (generation: number): string =>
  String(generation).padStart(8, "0");

const uniqueSuffix = (): string =>
  `${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffffff).toString(36)}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

export function validateLibraryState(state: LibraryStateV1): void {
  function fail(message: string): never {
    throw CoreError.store(`invalid library state: ${message}`);
  }
  if (!isRecord(state)) fail("state is not an object");
  if (state.schemaVersion !== SCHEMA_VERSION) {
    fail(`schemaVersion ${String(state.schemaVersion)} is not 1`);
  }
  if (!isInt(state.generation) || state.generation < 0) {
    fail("generation is not a non-negative integer");
  }
  for (const key of [
    "items",
    "versions",
    "blocks",
    "passages",
    "agentCitations",
    "readingEvents",
    "todayOverrides",
    "notes",
    "noteRevisions",
    "noteLinks",
    "tags",
    "tagAliases",
    "tagAssignments",
    "tagMerges",
    "tagAuditRows",
    "relations",
    "relationCitations",
    "relationDismissals",
    "agentTasks",
    "summaries",
    "summaryClaims",
    "summaryCitations",
    "chatMessages",
    "chatCitations",
    "savedViews",
    "settings",
  ] as const) {
    if (!Array.isArray(state[key])) fail(`${key} is not an array`);
  }

  const itemIds = new Set<string>();
  for (const item of state.items) {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id.startsWith("ci_")) {
      fail("item id is malformed");
    }
    if (itemIds.has(item.id)) fail(`duplicate item ${item.id}`);
    itemIds.add(item.id);
    for (const field of ["title", "author", "source", "canonicalUrl", "contentType", "currentVersionId", "readingState", "completionKind"] as const) {
      if (typeof item[field] !== "string") fail(`item ${item.id} field ${field} is not a string`);
    }
    if (!isInt(item.progressBps) || !isInt(item.acquiredAtMs) || !isInt(item.updatedAtMs)) {
      fail(`item ${item.id} has non-integer counters`);
    }
    for (const field of ["lastOpenedAtMs", "completedAtMs", "archivedAtMs", "shortlistedAtMs", "triagedAtMs", "plannedForMs"] as const) {
      if (item[field] !== null && !isInt(item[field])) {
        fail(`item ${item.id} field ${field} is not an integer or null`);
      }
    }
  }

  const versionsById = new Map<string, LibraryStateV1["versions"][number]>();
  const ordinals = new Set<string>();
  for (const version of state.versions) {
    if (!isRecord(version) || typeof version.id !== "string" || !version.id.startsWith("cv_")) {
      fail("version id is malformed");
    }
    if (versionsById.has(version.id)) fail(`duplicate version ${version.id}`);
    versionsById.set(version.id, version);
    if (typeof version.contentId !== "string") {
      fail(`version ${version.id} contentId is not a string`);
    }
    if (!itemIds.has(version.contentId)) fail(`version ${version.id} references missing item`);
    if (!isInt(version.ordinal) || version.ordinal < 1) fail(`version ${version.id} ordinal is invalid`);
    const ordinalKey = `${version.contentId}#${version.ordinal}`;
    if (ordinals.has(ordinalKey)) fail(`duplicate ordinal for ${version.contentId}`);
    ordinals.add(ordinalKey);
    if (
      version.state !== "pending" &&
      version.state !== "succeeded" &&
      version.state !== "failed"
    ) {
      fail(`version ${version.id} state ${String(version.state)} is invalid`);
    }
    for (const field of ["originalMediaType", "normalizedMediaType", "parser", "sanitizer", "retrieval"] as const) {
      if (typeof version[field] !== "string") {
        fail(`version ${version.id} field ${field} is not a string`);
      }
    }
    if (!isInt(version.createdAtMs)) {
      fail(`version ${version.id} createdAtMs is not an integer`);
    }
    for (const [field, sizeField] of [
      ["originalHash", "originalSize"],
      ["normalizedHash", "normalizedSize"],
    ] as const) {
      const hash = version[field];
      const size = version[sizeField];
      if (!isInt(size) || size < 0) {
        fail(`version ${version.id} field ${sizeField} is not a non-negative integer`);
      }
      if (typeof hash !== "string") {
        fail(`version ${version.id} field ${field} is not a sha256 hash`);
      }
      if (hash === "") {
        if (version.state === "succeeded") {
          fail(`version ${version.id} field ${field} is not a sha256 hash`);
        }
        if (size !== 0) {
          fail(`version ${version.id} field ${field} is empty but ${sizeField} is ${size}`);
        }
      } else if (!/^[0-9a-f]{64}$/.test(hash)) {
        fail(`version ${version.id} field ${field} is not a sha256 hash`);
      }
    }
    if (version.finalizedAtMs !== null && !isInt(version.finalizedAtMs)) {
      fail(`version ${version.id} finalizedAtMs is invalid`);
    }
    for (const field of ["failureCode", "failureMessage"] as const) {
      if (version[field] !== undefined && typeof version[field] !== "string") {
        fail(`version ${version.id} field ${field} is not a string`);
      }
    }
    if (!Array.isArray(version.aliases) || version.aliases.some((a) => typeof a !== "string")) {
      fail(`version ${version.id} aliases are malformed`);
    }
  }

  for (const item of state.items) {
    if (item.currentVersionId !== "") {
      const version = versionsById.get(item.currentVersionId);
      if (!version) fail(`item ${item.id} references missing current version`);
      if (version.contentId !== item.id) fail(`item ${item.id} current version belongs to another item`);
    }
  }

  const blocksById = new Map<string, LibraryStateV1["blocks"][number]>();
  const blockOrdinals = new Set<string>();
  for (const block of state.blocks) {
    if (!isRecord(block) || typeof block.id !== "string" || !block.id.startsWith("tb_")) {
      fail("block id is malformed");
    }
    if (blocksById.has(block.id)) fail(`duplicate block ${block.id}`);
    blocksById.set(block.id, block);
    if (typeof block.versionId !== "string" || typeof block.contentId !== "string") {
      fail(`block ${block.id} versionId and contentId must be strings`);
    }
    const version = versionsById.get(block.versionId);
    if (!version) fail(`block ${block.id} references missing version`);
    if (version.contentId !== block.contentId) fail(`block ${block.id} content does not match its version`);
    if (!isInt(block.ordinal) || block.ordinal < 0) fail(`block ${block.id} ordinal is invalid`);
    const blockKey = `${block.versionId}#${block.ordinal}`;
    if (blockOrdinals.has(blockKey)) {
      fail(`duplicate block ordinal ${block.ordinal} for version ${block.versionId}`);
    }
    blockOrdinals.add(blockKey);
    if (!isInt(block.startRune) || !isInt(block.endRune) || block.startRune < 0 || block.endRune <= block.startRune) {
      fail(`block ${block.id} range is invalid`);
    }
    if (block.page !== null && (!isInt(block.page) || block.page < 1)) {
      fail(`block ${block.id} page is invalid`);
    }
    if (typeof block.kind !== "string" || !isBlockKind(block.kind)) {
      fail(`block ${block.id} kind ${String(block.kind)} is not one of ${BLOCK_KINDS.join(",")}`);
    }
    if (typeof block.anchor !== "string" || block.anchor === "") {
      fail(`block ${block.id} anchor is empty`);
    }
  }

  const checkAnchor = (
    owner: string,
    anchor: {
      contentId: string;
      versionId: string;
      blockId: string;
      startRune: number;
      endRune: number;
    },
  ): void => {
    const block = blocksById.get(anchor.blockId);
    if (!block) fail(`${owner} references missing block ${anchor.blockId}`);
    if (block.contentId !== anchor.contentId || block.versionId !== anchor.versionId) {
      fail(`${owner} block does not belong to its item version`);
    }
    if (
      !isInt(anchor.startRune) ||
      !isInt(anchor.endRune) ||
      anchor.startRune < block.startRune ||
      anchor.endRune > block.endRune ||
      anchor.endRune <= anchor.startRune
    ) {
      fail(`${owner} range is outside its block`);
    }
  };

  for (const passage of state.passages) {
    if (!isRecord(passage)) fail("passage is not an object");
    if (typeof passage.resourceId !== "string" || passage.resourceId === "") {
      fail("passage resourceId is not a non-empty string");
    }
    for (const field of ["contentId", "versionId", "blockId", "quote"] as const) {
      if (typeof passage[field] !== "string") {
        fail(`passage ${passage.resourceId} field ${field} is not a string`);
      }
    }
    if (!isInt(passage.startRune) || !isInt(passage.endRune) || !isInt(passage.createdAtMs)) {
      fail(`passage ${passage.resourceId} range and createdAtMs must be integers`);
    }
    if (passage.page !== null && (!isInt(passage.page) || passage.page < 1)) {
      fail(`passage ${passage.resourceId} page is invalid`);
    }
    if (passage.kind !== undefined && typeof passage.kind !== "string") {
      fail(`passage ${passage.resourceId} kind is not a string`);
    }
    checkAnchor(`passage ${passage.resourceId}`, passage);
  }
  for (const citation of state.agentCitations) {
    if (!isRecord(citation)) fail("agent citation is not an object");
    if (typeof citation.resourceId !== "string" || citation.resourceId === "") {
      fail("agent citation resourceId is not a non-empty string");
    }
    for (const field of ["taskId", "contentId", "versionId", "blockId", "quote", "claimText"] as const) {
      if (typeof citation[field] !== "string") {
        fail(`agent citation ${citation.resourceId} field ${field} is not a string`);
      }
    }
    if (!isInt(citation.startRune) || !isInt(citation.endRune) || !isInt(citation.createdAtMs)) {
      fail(`agent citation ${citation.resourceId} range and createdAtMs must be integers`);
    }
    if (citation.page !== null && (!isInt(citation.page) || citation.page < 1)) {
      fail(`agent citation ${citation.resourceId} page is invalid`);
    }
    for (const field of ["claimOrdinal", "ordinal", "summaryVersion"] as const) {
      if (citation[field] !== undefined && !isInt(citation[field])) {
        fail(`agent citation ${citation.resourceId} field ${field} is not an integer`);
      }
    }
    for (const field of ["agentId", "modelId", "language", "coverage"] as const) {
      if (citation[field] !== undefined && typeof citation[field] !== "string") {
        fail(`agent citation ${citation.resourceId} field ${field} is not a string`);
      }
    }
    if (citation.partial !== undefined && typeof citation.partial !== "boolean") {
      fail(`agent citation ${citation.resourceId} field partial is not a boolean`);
    }
    checkAnchor(`agent citation ${citation.resourceId}`, citation);
  }

  for (const event of state.readingEvents) {
    if (!isRecord(event)) fail("reading event is not an object");
    if (typeof event.id !== "string" || event.id === "") {
      fail("reading event id is not a non-empty string");
    }
    if (typeof event.contentId !== "string") {
      fail(`reading event ${event.id} contentId is not a string`);
    }
    for (const field of ["kind", "state", "completionKind"] as const) {
      if (typeof event[field] !== "string") {
        fail(`reading event ${event.id} field ${field} is not a string`);
      }
    }
    if (!isInt(event.atMs) || !isInt(event.progressBps)) {
      fail(`reading event ${event.id} atMs and progressBps must be integers`);
    }
    if (typeof event.archived !== "boolean" || typeof event.shortlisted !== "boolean") {
      fail(`reading event ${event.id} archived and shortlisted must be booleans`);
    }
    if (!itemIds.has(event.contentId)) fail(`reading event references missing item ${event.contentId}`);
  }
  const overrideIds = new Set<string>();
  for (const override of state.todayOverrides) {
    if (!isRecord(override)) fail("today override is not an object");
    if (typeof override.contentId !== "string") {
      fail("today override contentId is not a string");
    }
    if (!isInt(override.position) || !isInt(override.updatedAtMs)) {
      fail(`today override for ${override.contentId} position and updatedAtMs must be integers`);
    }
    if (override.hiddenAtMs !== null && !isInt(override.hiddenAtMs)) {
      fail(`today override for ${override.contentId} hiddenAtMs is invalid`);
    }
    if (!itemIds.has(override.contentId)) fail(`today override references missing item ${override.contentId}`);
    if (overrideIds.has(override.contentId)) fail(`duplicate today override for ${override.contentId}`);
    overrideIds.add(override.contentId);
  }
  const noteIds = new Set<string>();
  for (const note of state.notes) {
    if (!isRecord(note)) fail("note is not an object");
    if (typeof note.id !== "string" || note.id === "") {
      fail("note id is not a non-empty string");
    }
    for (const field of ["resourceId", "contentId", "title", "markdown"] as const) {
      if (typeof note[field] !== "string") {
        fail(`note ${note.id} field ${field} is not a string`);
      }
    }
    if (!isInt(note.revision) || !isInt(note.createdAtMs) || !isInt(note.updatedAtMs)) {
      fail(`note ${note.id} revision and timestamps must be integers`);
    }
    if (noteIds.has(note.id)) fail(`duplicate note ${note.id}`);
    noteIds.add(note.id);
    if (note.contentId !== "" && !itemIds.has(note.contentId)) {
      fail(`note ${note.id} references missing item`);
    }
  }
  for (const revision of state.noteRevisions) {
    if (!isRecord(revision)) fail("note revision is not an object");
    if (typeof revision.noteId !== "string") {
      fail("note revision noteId is not a string");
    }
    for (const field of ["title", "markdown", "origin", "taskId"] as const) {
      if (typeof revision[field] !== "string") {
        fail(`note revision for ${revision.noteId} field ${field} is not a string`);
      }
    }
    if (!isInt(revision.revision) || !isInt(revision.parentRevision) || !isInt(revision.createdAtMs)) {
      fail(`note revision for ${revision.noteId} revision fields must be integers`);
    }
    if (!noteIds.has(revision.noteId)) fail(`note revision references missing note ${revision.noteId}`);
  }
  for (const link of state.noteLinks) {
    if (!isRecord(link)) fail("note link is not an object");
    if (typeof link.noteId !== "string") {
      fail("note link noteId is not a string");
    }
    if (typeof link.resourceId !== "string" || link.resourceId === "") {
      fail(`note link ${link.noteId} resourceId is empty`);
    }
    for (const field of ["kind", "contentId", "versionId", "blockId", "quote"] as const) {
      if (typeof link[field] !== "string") {
        fail(`note link ${link.noteId} field ${field} is not a string`);
      }
    }
    if (!isInt(link.startRune) || !isInt(link.endRune) || !isInt(link.createdAtMs)) {
      fail(`note link ${link.noteId} range and createdAtMs must be integers`);
    }
    if (link.page !== null && (!isInt(link.page) || link.page < 1)) {
      fail(`note link ${link.noteId} page is invalid`);
    }
    if (!noteIds.has(link.noteId)) fail(`note link references missing note ${link.noteId}`);
    if (link.blockId === "" && link.versionId === "") {
      if (link.startRune !== 0 || link.endRune !== 0) {
        fail(`note link ${link.noteId} has no anchor block but a non-zero range`);
      }
      if (link.contentId !== "" && !itemIds.has(link.contentId)) {
        fail(`note link ${link.noteId} references missing item ${link.contentId}`);
      }
      continue;
    }
    checkAnchor(`note link ${link.noteId}`, link);
  }

  const storedTagName = (value: unknown, owner: string): string => {
    if (typeof value !== "string") fail(`${owner} name is not a string`);
    let normalized: string;
    try {
      normalized = normalizeTagName(value);
    } catch {
      fail(`${owner} name is not a canonical tag name`);
    }
    if (normalized !== value) {
      fail(`${owner} name ${value} is not canonical`);
    }
    return value;
  };
  const tagOrigin = (value: unknown, owner: string): void => {
    if (value !== "human" && value !== "agent") {
      fail(`${owner} origin ${String(value)} is invalid`);
    }
  };

  const tagsById = new Map<string, LibraryStateV1["tags"][number]>();
  const activeTagNames = new Set<string>();
  for (const tag of state.tags) {
    if (!isRecord(tag) || typeof tag.id !== "string" || !tag.id.startsWith("tg_")) {
      fail("tag id is malformed");
    }
    if (tagsById.has(tag.id)) fail(`duplicate tag ${tag.id}`);
    tagsById.set(tag.id, tag);
    storedTagName(tag.name, `tag ${tag.id}`);
    tagOrigin(tag.origin, `tag ${tag.id}`);
    if (tag.taskId !== undefined && typeof tag.taskId !== "string") {
      fail(`tag ${tag.id} taskId is not a string`);
    }
    if (!isInt(tag.createdAtMs)) fail(`tag ${tag.id} createdAtMs is not an integer`);
    if (typeof tag.mergedInto !== "string") {
      fail(`tag ${tag.id} mergedInto is not a string`);
    }
    if (tag.mergedInto === "") {
      if (tag.mergedAtMs !== null) fail(`tag ${tag.id} is active but has a merged time`);
      if (activeTagNames.has(tag.name)) {
        fail(`duplicate active tag name ${tag.name}`);
      }
      activeTagNames.add(tag.name);
    } else {
      if (!tag.mergedInto.startsWith("tg_")) {
        fail(`tag ${tag.id} mergedInto is malformed`);
      }
      if (tag.mergedInto === tag.id) {
        fail(`tag ${tag.id} is merged into itself`);
      }
      if (!isInt(tag.mergedAtMs)) {
        fail(`tag ${tag.id} is merged but has no integer merged time`);
      }
    }
  }
  for (const tag of state.tags) {
    // Every merged chain must end at an active tag. A revisited tag
    // is a cycle; a missing hop is a dangling reference.
    const seen = new Set<string>([tag.id]);
    let cursor = tag.mergedInto;
    while (cursor !== "") {
      const target = tagsById.get(cursor);
      if (!target) fail(`tag ${tag.id} merged chain references missing tag ${cursor}`);
      if (seen.has(target.id)) fail(`merged-tag cycle involving ${tag.id}`);
      seen.add(target.id);
      cursor = target.mergedInto;
    }
  }

  const mergesById = new Map<string, LibraryStateV1["tagMerges"][number]>();
  for (const merge of state.tagMerges) {
    if (!isRecord(merge) || typeof merge.id !== "string" || !merge.id.startsWith("tm_")) {
      fail("tag merge id is malformed");
    }
    if (mergesById.has(merge.id)) fail(`duplicate tag merge ${merge.id}`);
    mergesById.set(merge.id, merge);
    for (const field of ["sourceTagId", "targetTagId"] as const) {
      if (typeof merge[field] !== "string" || !merge[field].startsWith("tg_")) {
        fail(`tag merge ${merge.id} field ${field} is malformed`);
      }
    }
    if (merge.sourceTagId === merge.targetTagId) {
      fail(`tag merge ${merge.id} merges a tag into itself`);
    }
    storedTagName(merge.sourceName, `tag merge ${merge.id} source`);
    storedTagName(merge.targetName, `tag merge ${merge.id} target`);
    tagOrigin(merge.origin, `tag merge ${merge.id}`);
    if (merge.taskId !== undefined && typeof merge.taskId !== "string") {
      fail(`tag merge ${merge.id} taskId is not a string`);
    }
    if (merge.requestedSourceName !== undefined && typeof merge.requestedSourceName !== "string") {
      fail(`tag merge ${merge.id} requestedSourceName is not a string`);
    }
    if (merge.requestedTargetName !== undefined && typeof merge.requestedTargetName !== "string") {
      fail(`tag merge ${merge.id} requestedTargetName is not a string`);
    }
    if (!isInt(merge.moved) || merge.moved < 0 || !isInt(merge.duplicate) || merge.duplicate < 0) {
      fail(`tag merge ${merge.id} counts are invalid`);
    }
    if (!isInt(merge.createdAtMs)) fail(`tag merge ${merge.id} createdAtMs is not an integer`);
    for (const field of ["undoneAtMs", "supersededAtMs"] as const) {
      if (merge[field] !== null && !isInt(merge[field])) {
        fail(`tag merge ${merge.id} field ${field} is invalid`);
      }
    }
    if (merge.undoneAtMs !== null && merge.supersededAtMs !== null) {
      fail(`tag merge ${merge.id} is both undone and superseded`);
    }
  }

  const aliasNames = new Set<string>();
  for (const alias of state.tagAliases) {
    if (!isRecord(alias)) fail("tag alias is not an object");
    storedTagName(alias.name, "tag alias");
    if (aliasNames.has(alias.name)) fail(`duplicate tag alias ${alias.name}`);
    aliasNames.add(alias.name);
    if (activeTagNames.has(alias.name)) {
      fail(`tag alias ${alias.name} collides with an active tag name`);
    }
    if (typeof alias.tagId !== "string" || !tagsById.has(alias.tagId)) {
      fail(`tag alias ${String(alias.name)} references missing tag ${String(alias.tagId)}`);
    }
    tagOrigin(alias.origin, `tag alias ${alias.name}`);
    if (typeof alias.mergeId !== "string" || (alias.mergeId !== "" && !mergesById.has(alias.mergeId))) {
      fail(`tag alias ${alias.name} references missing merge ${String(alias.mergeId)}`);
    }
    if (
      typeof alias.originTagId !== "string" ||
      (alias.originTagId !== "" && !alias.originTagId.startsWith("tg_"))
    ) {
      fail(`tag alias ${alias.name} originTagId is malformed`);
    }
    if (!isInt(alias.createdAtMs)) fail(`tag alias ${alias.name} createdAtMs is not an integer`);
  }

  const knownResourceIds = new Set<string>();
  for (const item of state.items) knownResourceIds.add(item.id);
  for (const passage of state.passages) knownResourceIds.add(passage.resourceId);
  for (const citation of state.agentCitations) knownResourceIds.add(citation.resourceId);
  for (const note of state.notes) knownResourceIds.add(note.resourceId);
  const assignmentIds = new Set<string>();
  const assignmentPairs = new Set<string>();
  for (const assignment of state.tagAssignments) {
    if (
      !isRecord(assignment) ||
      typeof assignment.id !== "string" ||
      !assignment.id.startsWith("ta_")
    ) {
      fail("tag assignment id is malformed");
    }
    if (assignmentIds.has(assignment.id)) fail(`duplicate tag assignment ${assignment.id}`);
    assignmentIds.add(assignment.id);
    if (typeof assignment.tagId !== "string" || !tagsById.has(assignment.tagId)) {
      fail(`tag assignment ${assignment.id} references missing tag ${String(assignment.tagId)}`);
    }
    if (typeof assignment.resourceId !== "string" || assignment.resourceId === "") {
      fail(`tag assignment ${assignment.id} resourceId is empty`);
    }
    if (!knownResourceIds.has(assignment.resourceId)) {
      fail(`tag assignment ${assignment.id} references missing resource ${assignment.resourceId}`);
    }
    const pair = `${assignment.tagId}#${assignment.resourceId}`;
    if (assignmentPairs.has(pair)) {
      fail(`duplicate tag assignment for ${assignment.tagId} on ${assignment.resourceId}`);
    }
    assignmentPairs.add(pair);
    tagOrigin(assignment.origin, `tag assignment ${assignment.id}`);
    if (typeof assignment.reason !== "string" || typeof assignment.taskId !== "string") {
      fail(`tag assignment ${assignment.id} reason and taskId must be strings`);
    }
    if (!isInt(assignment.createdAtMs)) {
      fail(`tag assignment ${assignment.id} createdAtMs is not an integer`);
    }
    if (typeof assignment.mergeId !== "string") {
      fail(`tag assignment ${assignment.id} mergeId is not a string`);
    }
    if (assignment.mergeRole !== "" && assignment.mergeRole !== "moved" && assignment.mergeRole !== "duplicate") {
      fail(`tag assignment ${assignment.id} mergeRole is invalid`);
    }
    if (assignment.mergeId === "") {
      if (assignment.mergeRole !== "") {
        fail(`tag assignment ${assignment.id} has a merge role without a merge`);
      }
    } else {
      const merge = mergesById.get(assignment.mergeId);
      if (!merge) {
        fail(`tag assignment ${assignment.id} references missing merge ${assignment.mergeId}`);
      }
      if (assignment.mergeRole === "moved" && assignment.tagId !== merge.targetTagId) {
        fail(`tag assignment ${assignment.id} moved role does not match its merge target`);
      }
      if (assignment.mergeRole === "duplicate" && assignment.tagId !== merge.sourceTagId) {
        fail(`tag assignment ${assignment.id} duplicate role does not match its merge source`);
      }
      if (assignment.mergeRole === "") {
        fail(`tag assignment ${assignment.id} has a merge without a role`);
      }
    }
  }

  const tagAuditActions = new Set([
    "create",
    "rename",
    "assign",
    "unassign",
    "merge",
    "undo_merge",
    "delete",
  ]);
  const auditIds = new Set<string>();
  for (const audit of state.tagAuditRows) {
    if (!isRecord(audit) || typeof audit.id !== "string" || !audit.id.startsWith("au_")) {
      fail("tag audit id is malformed");
    }
    if (auditIds.has(audit.id)) fail(`duplicate tag audit ${audit.id}`);
    auditIds.add(audit.id);
    // Audit rows survive tag deletion, so tagId is shape-checked
    // only: "" or a tg_ id that may no longer exist.
    if (typeof audit.tagId !== "string" || (audit.tagId !== "" && !audit.tagId.startsWith("tg_"))) {
      fail(`tag audit ${audit.id} tagId is malformed`);
    }
    if (typeof audit.mergeId !== "string" || (audit.mergeId !== "" && !audit.mergeId.startsWith("tm_"))) {
      fail(`tag audit ${audit.id} mergeId is malformed`);
    }
    if (typeof audit.action !== "string" || !tagAuditActions.has(audit.action)) {
      fail(`tag audit ${audit.id} action is invalid`);
    }
    tagOrigin(audit.origin, `tag audit ${audit.id}`);
    if (typeof audit.before !== "string" || typeof audit.after !== "string") {
      fail(`tag audit ${audit.id} before and after must be strings`);
    }
    if (!isInt(audit.createdAtMs)) fail(`tag audit ${audit.id} createdAtMs is not an integer`);
  }

  // The directed key is the full five-field tuple; reverse is different.
  // Citation ranges are checked against stored blocks here; the service
  // checks the blob slice at write time.
  const relationKey = (
    fromResourceId: unknown,
    toResourceId: unknown,
    relationType: unknown,
    fromVersionId: unknown,
    toVersionId: unknown,
  ): string =>
    JSON.stringify([
      fromResourceId,
      toResourceId,
      relationType,
      fromVersionId,
      toVersionId,
    ]);
  const checkRelationEndpointVersion = (
    owner: string,
    versionId: unknown,
    endpointId: string,
  ): void => {
    if (typeof versionId !== "string") {
      fail(`${owner} version id is not a string`);
    }
    if (versionId === "") return;
    const version = versionsById.get(versionId);
    if (!version) fail(`${owner} references missing version ${versionId}`);
    if (version.contentId !== endpointId) {
      fail(
        `${owner} version ${versionId} belongs to ${version.contentId}, not ${endpointId}`,
      );
    }
  };

  const relationsById = new Map<string, LibraryStateV1["relations"][number]>();
  const relationKeys = new Set<string>();
  for (const relation of state.relations) {
    if (
      !isRecord(relation) ||
      typeof relation.id !== "string" ||
      !relation.id.startsWith("rl_")
    ) {
      fail("relation id is malformed");
    }
    if (relationsById.has(relation.id)) {
      fail(`duplicate relation ${relation.id}`);
    }
    relationsById.set(relation.id, relation);
    for (const field of ["fromResourceId", "toResourceId"] as const) {
      if (typeof relation[field] !== "string" || relation[field] === "") {
        fail(`relation ${relation.id} field ${field} is empty`);
      }
      if (!itemIds.has(relation[field])) {
        fail(
          `relation ${relation.id} references missing item ${relation[field]}`,
        );
      }
    }
    if (relation.fromResourceId === relation.toResourceId) {
      fail(`relation ${relation.id} connects a resource to itself`);
    }
    if (
      typeof relation.relationType !== "string" ||
      !isRelationType(relation.relationType)
    ) {
      fail(
        `relation ${relation.id} type ${String(relation.relationType)} is invalid`,
      );
    }
    if (
      typeof relation.status !== "string" ||
      !isRelationStatus(relation.status)
    ) {
      fail(
        `relation ${relation.id} status ${String(relation.status)} is invalid`,
      );
    }
    tagOrigin(relation.origin, `relation ${relation.id}`);
    for (const field of ["rationale", "evidence"] as const) {
      if (typeof relation[field] !== "string" || relation[field].trim() === "") {
        fail(`relation ${relation.id} field ${field} is empty`);
      }
    }
    if (typeof relation.taskId !== "string") {
      fail(`relation ${relation.id} taskId is not a string`);
    }
    if (!isInt(relation.createdAtMs) || !isInt(relation.updatedAtMs)) {
      fail(`relation ${relation.id} timestamps must be integers`);
    }
    checkRelationEndpointVersion(
      `relation ${relation.id} from`,
      relation.fromVersionId,
      relation.fromResourceId,
    );
    checkRelationEndpointVersion(
      `relation ${relation.id} to`,
      relation.toVersionId,
      relation.toResourceId,
    );
    const key = relationKey(
      relation.fromResourceId,
      relation.toResourceId,
      relation.relationType,
      relation.fromVersionId,
      relation.toVersionId,
    );
    if (relationKeys.has(key)) {
      fail(
        `duplicate relation key for ${relation.fromResourceId} to ${relation.toResourceId} (${relation.relationType})`,
      );
    }
    relationKeys.add(key);
  }

  const citationKeys = new Set<string>();
  const citationCounts = new Map<string, number>();
  for (const citation of state.relationCitations) {
    if (!isRecord(citation)) fail("relation citation is not an object");
    if (typeof citation.relationId !== "string") {
      fail("relation citation relationId is not a string");
    }
    const relation = relationsById.get(citation.relationId);
    if (!relation) {
      fail(
        `relation citation references missing relation ${citation.relationId}`,
      );
    }
    if (citation.side !== "from" && citation.side !== "to") {
      fail(
        `relation citation ${citation.relationId} side ${String(citation.side)} is invalid`,
      );
    }
    const endpointId =
      citation.side === "from"
        ? relation.fromResourceId
        : relation.toResourceId;
    const owner = `relation citation ${citation.relationId} ${citation.side}`;
    if (!isInt(citation.ordinal) || citation.ordinal < 0) {
      fail(`${owner} ordinal is invalid`);
    }
    const citationKey = `${citation.relationId}#${citation.side}#${citation.ordinal}`;
    if (citationKeys.has(citationKey)) {
      fail(`duplicate relation citation ${citationKey}`);
    }
    citationKeys.add(citationKey);
    const sideKey = `${citation.relationId}#${citation.side}`;
    const sideCount = (citationCounts.get(sideKey) ?? 0) + 1;
    if (sideCount > MAX_RELATION_EVIDENCE_PER_SIDE) {
      fail(
        `${owner} exceeds ${MAX_RELATION_EVIDENCE_PER_SIDE} citations per side`,
      );
    }
    citationCounts.set(sideKey, sideCount);
    if (typeof citation.versionId !== "string" || citation.versionId === "") {
      fail(`${owner} versionId is empty`);
    }
    const version = versionsById.get(citation.versionId);
    if (!version) {
      fail(`${owner} references missing version ${citation.versionId}`);
    }
    if (version.contentId !== endpointId) {
      fail(
        `${owner} version ${citation.versionId} belongs to ${version.contentId}, not ${endpointId}`,
      );
    }
    if (typeof citation.blockId !== "string" || citation.blockId === "") {
      fail(`${owner} blockId is empty`);
    }
    const block = blocksById.get(citation.blockId);
    if (!block) fail(`${owner} references missing block ${citation.blockId}`);
    if (block.versionId !== citation.versionId || block.contentId !== endpointId) {
      fail(`${owner} block does not belong to its version and endpoint`);
    }
    if (
      !isInt(citation.startRune) ||
      !isInt(citation.endRune) ||
      citation.startRune < block.startRune ||
      citation.endRune > block.endRune ||
      citation.endRune <= citation.startRune
    ) {
      fail(`${owner} range is outside its block`);
    }
    if (typeof citation.quote !== "string" || citation.quote === "") {
      fail(`${owner} quote is empty`);
    }
    if (runeCount(citation.quote) !== citation.endRune - citation.startRune) {
      fail(`${owner} quote does not match its range`);
    }
    if (citation.page !== null && (!isInt(citation.page) || citation.page < 1)) {
      fail(`${owner} page is invalid`);
    }
    if (citation.page !== block.page) {
      fail(
        `${owner} page ${String(citation.page)} does not match block page ${String(block.page)}`,
      );
    }
  }

  const dismissalKeys = new Set<string>();
  for (const dismissal of state.relationDismissals) {
    if (!isRecord(dismissal)) fail("relation dismissal is not an object");
    for (const field of ["fromResourceId", "toResourceId"] as const) {
      if (typeof dismissal[field] !== "string" || dismissal[field] === "") {
        fail(`relation dismissal field ${field} is empty`);
      }
      if (!itemIds.has(dismissal[field])) {
        fail(
          `relation dismissal references missing item ${dismissal[field]}`,
        );
      }
    }
    if (dismissal.fromResourceId === dismissal.toResourceId) {
      fail("relation dismissal connects a resource to itself");
    }
    if (
      typeof dismissal.relationType !== "string" ||
      !isRelationType(dismissal.relationType)
    ) {
      fail(
        `relation dismissal type ${String(dismissal.relationType)} is invalid`,
      );
    }
    if (!isInt(dismissal.dismissedAtMs)) {
      fail("relation dismissal dismissedAtMs is not an integer");
    }
    checkRelationEndpointVersion(
      "relation dismissal from",
      dismissal.fromVersionId,
      dismissal.fromResourceId,
    );
    checkRelationEndpointVersion(
      "relation dismissal to",
      dismissal.toVersionId,
      dismissal.toResourceId,
    );
    const key = relationKey(
      dismissal.fromResourceId,
      dismissal.toResourceId,
      dismissal.relationType,
      dismissal.fromVersionId,
      dismissal.toVersionId,
    );
    if (dismissalKeys.has(key)) {
      fail("duplicate relation dismissal key");
    }
    dismissalKeys.add(key);
  }

  // A task is the lifecycle record; summaries and chat messages are its
  // artifacts. The validator checks identity, timestamps, lineage, result
  // pointers and citation anchors; the service checks the blob slice.
  const tasksById = new Map<string, LibraryStateV1["agentTasks"][number]>();
  const activeTaskByKey = new Map<string, string>();
  const taskKeyIdentity = new Map<string, string>();
  for (const task of state.agentTasks) {
    if (
      !isRecord(task) ||
      typeof task.id !== "string" ||
      !task.id.startsWith("tk_")
    ) {
      fail("agent task id is malformed");
    }
    if (tasksById.has(task.id)) fail(`duplicate agent task ${task.id}`);
    tasksById.set(task.id, task);
    if (typeof task.kind !== "string" || !isTaskKind(task.kind)) {
      fail(`agent task ${task.id} kind ${String(task.kind)} is invalid`);
    }
    if (typeof task.state !== "string" || !isTaskState(task.state)) {
      fail(`agent task ${task.id} state ${String(task.state)} is invalid`);
    }
    for (const field of ["agentId", "provider", "modelId", "language", "idempotencyKey"] as const) {
      if (typeof task[field] !== "string" || task[field].trim() === "") {
        fail(`agent task ${task.id} field ${field} is empty`);
      }
    }
    if (typeof task.contentId !== "string" || !itemIds.has(task.contentId)) {
      fail(`agent task ${task.id} references missing item ${String(task.contentId)}`);
    }
    if (typeof task.parentTaskId !== "string") {
      fail(`agent task ${task.id} parentTaskId is not a string`);
    }
    if (
      task.parentTaskId !== "" &&
      (!task.parentTaskId.startsWith("tk_") || task.parentTaskId === task.id)
    ) {
      fail(`agent task ${task.id} parentTaskId is malformed`);
    }
    if (typeof task.resultResourceId !== "string") {
      fail(`agent task ${task.id} resultResourceId is not a string`);
    }
    if (!isInt(task.attempts) || task.attempts < 1) {
      fail(`agent task ${task.id} attempts is invalid`);
    }
    if (typeof task.errorCode !== "string" || typeof task.errorMessage !== "string") {
      fail(`agent task ${task.id} error fields must be strings`);
    }
    if (!isInt(task.createdAtMs) || !isInt(task.updatedAtMs)) {
      fail(`agent task ${task.id} timestamps must be integers`);
    }
    for (const field of ["startedAtMs", "firstResultAtMs", "completedAtMs"] as const) {
      if (task[field] !== null && !isInt(task[field])) {
        fail(`agent task ${task.id} field ${field} is not an integer or null`);
      }
    }
    const terminal =
      task.state === "succeeded" || task.state === "failed" || task.state === "cancelled";
    if (task.state === "queued") {
      if (task.startedAtMs !== null || task.firstResultAtMs !== null || task.completedAtMs !== null) {
        fail(`agent task ${task.id} is queued but has lifecycle timestamps`);
      }
    }
    if (task.state === "running") {
      if (task.startedAtMs === null || task.completedAtMs !== null) {
        fail(`agent task ${task.id} is running without a start time`);
      }
    }
    if (task.state === "succeeded") {
      if (task.startedAtMs === null || task.completedAtMs === null) {
        fail(`agent task ${task.id} succeeded without start and completion times`);
      }
      if (task.kind === "summarize" && task.resultResourceId === "") {
        fail(`agent task ${task.id} succeeded without a summary result`);
      }
      if (task.errorCode !== "" || task.errorMessage !== "") {
        fail(`agent task ${task.id} succeeded with a stale error`);
      }
    }
    if (task.state === "failed") {
      if (task.completedAtMs === null || task.errorCode === "") {
        fail(`agent task ${task.id} failed without a completion time and error code`);
      }
    }
    if (task.state === "cancelled" && task.completedAtMs === null) {
      fail(`agent task ${task.id} cancelled without a completion time`);
    }
    if (terminal && task.resultResourceId !== "" && task.state !== "succeeded") {
      fail(`agent task ${task.id} is ${task.state} but carries a result`);
    }
    if (!terminal && (task.resultResourceId !== "" || task.errorCode !== "" || task.errorMessage !== "")) {
      fail(`agent task ${task.id} is ${task.state} but carries a result or an error`);
    }
    if (task.state === "cancelled" && (task.errorCode !== "" || task.errorMessage !== "")) {
      fail(`agent task ${task.id} cancelled with a stale error`);
    }
    if (task.startedAtMs !== null && task.startedAtMs < task.createdAtMs) {
      fail(`agent task ${task.id} started before it was created`);
    }
    if (task.firstResultAtMs !== null) {
      if (task.startedAtMs === null || task.firstResultAtMs < task.startedAtMs) {
        fail(`agent task ${task.id} first result precedes its start`);
      }
    }
    if (task.completedAtMs !== null) {
      if (task.completedAtMs < task.createdAtMs) {
        fail(`agent task ${task.id} completed before it was created`);
      }
      if (task.startedAtMs !== null && task.completedAtMs < task.startedAtMs) {
        fail(`agent task ${task.id} completed before it started`);
      }
    }
    const identity = JSON.stringify([
      task.kind,
      task.contentId,
      task.agentId,
      task.provider,
      task.modelId,
      task.language,
    ]);
    const knownIdentity = taskKeyIdentity.get(task.idempotencyKey);
    if (knownIdentity !== undefined && knownIdentity !== identity) {
      fail(`agent task ${task.id} reuses its idempotency key for another task identity`);
    }
    taskKeyIdentity.set(task.idempotencyKey, identity);
    if (task.state === "queued" || task.state === "running") {
      if (activeTaskByKey.has(task.idempotencyKey)) {
        fail(`multiple active agent tasks share idempotency key ${task.idempotencyKey}`);
      }
      activeTaskByKey.set(task.idempotencyKey, task.id);
    }
  }
  for (const task of state.agentTasks) {
    if (task.parentTaskId === "") continue;
    const parent = tasksById.get(task.parentTaskId);
    if (!parent) {
      fail(`agent task ${task.id} references missing parent ${task.parentTaskId}`);
    }
    if (parent.idempotencyKey !== task.idempotencyKey) {
      fail(`agent task ${task.id} parent belongs to another idempotency key`);
    }
    const seen = new Set<string>([task.id]);
    let cursor: string = task.parentTaskId;
    while (cursor !== "") {
      if (seen.has(cursor)) {
        fail(`agent task ${task.id} has a cyclic parent chain`);
      }
      seen.add(cursor);
      const next = tasksById.get(cursor);
      if (!next) break;
      cursor = next.parentTaskId;
    }
  }

  const checkAgentAnchor = (
    owner: string,
    contentId: string,
    citation: {
      versionId: string;
      blockId: string;
      quote: string;
      startRune: number;
      endRune: number;
      page: number | null;
    },
  ): void => {
    for (const field of ["versionId", "blockId"] as const) {
      if (typeof citation[field] !== "string" || citation[field] === "") {
        fail(`${owner} field ${field} is empty`);
      }
    }
    const version = versionsById.get(citation.versionId);
    if (!version) fail(`${owner} references missing version ${citation.versionId}`);
    if (version.contentId !== contentId) {
      fail(`${owner} version ${citation.versionId} belongs to ${version.contentId}, not ${contentId}`);
    }
    const block = blocksById.get(citation.blockId);
    if (!block) fail(`${owner} references missing block ${citation.blockId}`);
    if (block.versionId !== citation.versionId || block.contentId !== contentId) {
      fail(`${owner} block does not belong to its version and item`);
    }
    if (
      !isInt(citation.startRune) ||
      !isInt(citation.endRune) ||
      citation.startRune < block.startRune ||
      citation.endRune > block.endRune ||
      citation.endRune <= citation.startRune
    ) {
      fail(`${owner} range is outside its block`);
    }
    if (typeof citation.quote !== "string" || citation.quote === "") {
      fail(`${owner} quote is empty`);
    }
    if (runeCount(citation.quote) !== citation.endRune - citation.startRune) {
      fail(`${owner} quote does not match its range`);
    }
    if (citation.page !== null && (!isInt(citation.page) || citation.page < 1)) {
      fail(`${owner} page is invalid`);
    }
    if (citation.page !== block.page) {
      fail(`${owner} page ${String(citation.page)} does not match block page ${String(block.page)}`);
    }
  };

  const checkOrdinals = (owner: string, ordinals: number[]): void => {
    const sorted = [...ordinals].sort((a, b) => a - b);
    for (let index = 0; index < sorted.length; index++) {
      if (sorted[index] !== index) {
        fail(`${owner} ordinals are not contiguous from 0`);
      }
    }
  };

  const summariesByResourceId = new Map<string, LibraryStateV1["summaries"][number]>();
  const summaryVersions = new Set<string>();
  for (const summary of state.summaries) {
    if (
      !isRecord(summary) ||
      typeof summary.resourceId !== "string" ||
      !summary.resourceId.startsWith("rs_")
    ) {
      fail("summary resource id is malformed");
    }
    if (summariesByResourceId.has(summary.resourceId)) {
      fail(`duplicate summary ${summary.resourceId}`);
    }
    summariesByResourceId.set(summary.resourceId, summary);
    if (typeof summary.contentId !== "string" || !itemIds.has(summary.contentId)) {
      fail(`summary ${summary.resourceId} references missing item ${String(summary.contentId)}`);
    }
    if (typeof summary.taskId !== "string") {
      fail(`summary ${summary.resourceId} taskId is not a string`);
    }
    const task = tasksById.get(summary.taskId);
    if (!task) {
      fail(`summary ${summary.resourceId} references missing task ${summary.taskId}`);
    }
    if (task.kind !== "summarize") {
      fail(`summary ${summary.resourceId} task ${task.id} is ${task.kind}, not summarize`);
    }
    if (task.contentId !== summary.contentId) {
      fail(`summary ${summary.resourceId} task belongs to another item`);
    }
    if (task.state !== "succeeded" || task.resultResourceId !== summary.resourceId) {
      fail(`summary ${summary.resourceId} task did not succeed with this summary as its result`);
    }
    if (!isInt(summary.version) || summary.version < 1) {
      fail(`summary ${summary.resourceId} version is invalid`);
    }
    const versionKey = `${summary.contentId}#${summary.version}`;
    if (summaryVersions.has(versionKey)) {
      fail(`duplicate summary version ${summary.version} for item ${summary.contentId}`);
    }
    summaryVersions.add(versionKey);
    if (
      summary.agentId !== task.agentId ||
      summary.modelId !== task.modelId ||
      summary.language !== task.language
    ) {
      fail(`summary ${summary.resourceId} identity does not match its task`);
    }
    if (typeof summary.partial !== "boolean") {
      fail(`summary ${summary.resourceId} partial is not a boolean`);
    }
    if (typeof summary.coverage !== "string") {
      fail(`summary ${summary.resourceId} coverage is not a string`);
    }
    if (!isInt(summary.createdAtMs)) {
      fail(`summary ${summary.resourceId} createdAtMs is not an integer`);
    }
  }

  const claimOrdinalsBySummary = new Map<string, number[]>();
  const claimKeys = new Set<string>();
  for (const claim of state.summaryClaims) {
    if (!isRecord(claim)) fail("summary claim is not an object");
    if (typeof claim.summaryResourceId !== "string") {
      fail("summary claim summaryResourceId is not a string");
    }
    if (!summariesByResourceId.has(claim.summaryResourceId)) {
      fail(`summary claim references missing summary ${claim.summaryResourceId}`);
    }
    if (!isInt(claim.ordinal) || claim.ordinal < 0) {
      fail(`summary claim ${claim.summaryResourceId} ordinal is invalid`);
    }
    const key = `${claim.summaryResourceId}#${claim.ordinal}`;
    if (claimKeys.has(key)) fail(`duplicate summary claim ${key}`);
    claimKeys.add(key);
    const ordinals = claimOrdinalsBySummary.get(claim.summaryResourceId) ?? [];
    ordinals.push(claim.ordinal);
    claimOrdinalsBySummary.set(claim.summaryResourceId, ordinals);
    if (typeof claim.text !== "string" || claim.text.trim() === "") {
      fail(`summary claim ${key} text is empty`);
    }
  }
  for (const summary of state.summaries) {
    const ordinals = claimOrdinalsBySummary.get(summary.resourceId) ?? [];
    if (ordinals.length === 0) {
      fail(`summary ${summary.resourceId} has no claims`);
    }
    checkOrdinals(`summary ${summary.resourceId} claims`, ordinals);
  }

  const summaryCitationKeys = new Set<string>();
  const summaryCitationOrdinals = new Map<string, number[]>();
  for (const citation of state.summaryCitations) {
    if (!isRecord(citation)) fail("summary citation is not an object");
    if (typeof citation.summaryResourceId !== "string") {
      fail("summary citation summaryResourceId is not a string");
    }
    const summary = summariesByResourceId.get(citation.summaryResourceId);
    if (!summary) {
      fail(`summary citation references missing summary ${citation.summaryResourceId}`);
    }
    if (!isInt(citation.claimOrdinal) || citation.claimOrdinal < 0) {
      fail(`summary citation ${citation.summaryResourceId} claim ordinal is invalid`);
    }
    if (!claimKeys.has(`${citation.summaryResourceId}#${citation.claimOrdinal}`)) {
      fail(
        `summary citation ${citation.summaryResourceId} references missing claim ${citation.claimOrdinal}`,
      );
    }
    if (!isInt(citation.ordinal) || citation.ordinal < 0) {
      fail(`summary citation ${citation.summaryResourceId} ordinal is invalid`);
    }
    const key = `${citation.summaryResourceId}#${citation.claimOrdinal}#${citation.ordinal}`;
    if (summaryCitationKeys.has(key)) fail(`duplicate summary citation ${key}`);
    summaryCitationKeys.add(key);
    const group = `${citation.summaryResourceId}#${citation.claimOrdinal}`;
    const ordinals = summaryCitationOrdinals.get(group) ?? [];
    ordinals.push(citation.ordinal);
    summaryCitationOrdinals.set(group, ordinals);
    checkAgentAnchor(`summary citation ${key}`, summary.contentId, citation);
  }
  for (const claim of state.summaryClaims) {
    const group = `${claim.summaryResourceId}#${claim.ordinal}`;
    const ordinals = summaryCitationOrdinals.get(group) ?? [];
    if (ordinals.length === 0) {
      fail(`summary claim ${group} has no citations`);
    }
    checkOrdinals(`summary claim ${group} citations`, ordinals);
  }

  const messagesById = new Map<string, LibraryStateV1["chatMessages"][number]>();
  const messageSequences = new Set<string>();
  const assistantByTask = new Map<string, string>();
  for (const message of state.chatMessages) {
    if (
      !isRecord(message) ||
      typeof message.id !== "string" ||
      !message.id.startsWith("msg_")
    ) {
      fail("chat message id is malformed");
    }
    if (messagesById.has(message.id)) fail(`duplicate chat message ${message.id}`);
    messagesById.set(message.id, message);
    if (typeof message.contentId !== "string" || !itemIds.has(message.contentId)) {
      fail(`chat message ${message.id} references missing item ${String(message.contentId)}`);
    }
    if (typeof message.taskId !== "string") {
      fail(`chat message ${message.id} taskId is not a string`);
    }
    const task = tasksById.get(message.taskId);
    if (!task) {
      fail(`chat message ${message.id} references missing task ${message.taskId}`);
    }
    if (task.kind !== "chat") {
      fail(`chat message ${message.id} task ${task.id} is ${task.kind}, not chat`);
    }
    if (task.contentId !== message.contentId) {
      fail(`chat message ${message.id} task belongs to another item`);
    }
    if (message.role !== "user" && message.role !== "assistant") {
      fail(`chat message ${message.id} role ${String(message.role)} is invalid`);
    }
    if (typeof message.content !== "string" || message.content.trim() === "") {
      fail(`chat message ${message.id} content is empty`);
    }
    if (!isInt(message.sequence) || message.sequence < 1) {
      fail(`chat message ${message.id} sequence is invalid`);
    }
    const sequenceKey = `${message.contentId}#${message.sequence}`;
    if (messageSequences.has(sequenceKey)) {
      fail(`duplicate chat sequence ${message.sequence} for item ${message.contentId}`);
    }
    messageSequences.add(sequenceKey);
    if (!isInt(message.createdAtMs)) {
      fail(`chat message ${message.id} createdAtMs is not an integer`);
    }
    for (const field of ["agentId", "modelId", "language"] as const) {
      if (typeof message[field] !== "string") {
        fail(`chat message ${message.id} field ${field} is not a string`);
      }
    }
    if (message.role === "user") {
      if (message.agentId !== "" || message.modelId !== "" || message.language !== "") {
        fail(`chat message ${message.id} user turn carries agent identity`);
      }
    } else {
      if (
        message.agentId === "" ||
        message.modelId === "" ||
        message.language === "" ||
        message.agentId !== task.agentId ||
        message.modelId !== task.modelId ||
        message.language !== task.language
      ) {
        fail(`chat message ${message.id} assistant identity does not match its task`);
      }
      if (task.state !== "succeeded") {
        fail(`chat message ${message.id} assistant reply belongs to a non-succeeded task`);
      }
      if (assistantByTask.has(message.taskId)) {
        fail(`chat task ${message.taskId} has multiple assistant replies`);
      }
      assistantByTask.set(message.taskId, message.id);
    }
  }

  const chatCitationKeys = new Set<string>();
  const chatCitationOrdinals = new Map<string, number[]>();
  for (const citation of state.chatCitations) {
    if (!isRecord(citation)) fail("chat citation is not an object");
    if (typeof citation.messageId !== "string") {
      fail("chat citation messageId is not a string");
    }
    const message = messagesById.get(citation.messageId);
    if (!message) {
      fail(`chat citation references missing message ${citation.messageId}`);
    }
    if (message.role !== "assistant") {
      fail(`chat citation ${citation.messageId} belongs to a user turn`);
    }
    if (!isInt(citation.ordinal) || citation.ordinal < 0) {
      fail(`chat citation ${citation.messageId} ordinal is invalid`);
    }
    const key = `${citation.messageId}#${citation.ordinal}`;
    if (chatCitationKeys.has(key)) fail(`duplicate chat citation ${key}`);
    chatCitationKeys.add(key);
    const ordinals = chatCitationOrdinals.get(citation.messageId) ?? [];
    ordinals.push(citation.ordinal);
    chatCitationOrdinals.set(citation.messageId, ordinals);
    checkAgentAnchor(`chat citation ${key}`, message.contentId, citation);
  }
  for (const [messageId, ordinals] of chatCitationOrdinals) {
    checkOrdinals(`chat message ${messageId} citations`, ordinals);
  }

  // Every succeeded task must resolve its result pointer to the
  // artifact that task produced. A legacy chat completion left the
  // pointer empty, so a chat task may instead resolve through its
  // sole assistant reply; the service always writes the pointer.
  for (const task of state.agentTasks) {
    if (task.state !== "succeeded") continue;
    if (task.kind === "summarize") {
      const summary = summariesByResourceId.get(task.resultResourceId);
      if (!summary || summary.taskId !== task.id) {
        fail(`agent task ${task.id} result references missing summary ${task.resultResourceId}`);
      }
    } else if (task.kind === "chat") {
      if (task.resultResourceId === "") {
        if (!assistantByTask.has(task.id)) {
          fail(`agent task ${task.id} succeeded without an assistant reply`);
        }
      } else {
        const message = messagesById.get(task.resultResourceId);
        if (!message || message.taskId !== task.id || message.role !== "assistant") {
          fail(`agent task ${task.id} result references missing chat message ${task.resultResourceId}`);
        }
      }
    } else if (task.resultResourceId !== "") {
      const relation = relationsById.get(task.resultResourceId);
      if (!relation || relation.taskId !== task.id) {
        fail(`agent task ${task.id} result references missing relation ${task.resultResourceId}`);
      }
    }
  }

  const savedViewIds = new Set<string>();
  const savedViewNames = new Set<string>();
  for (const view of state.savedViews) {
    if (!isRecord(view) || typeof view.id !== "string" || !view.id.startsWith("sv_")) {
      fail("saved view id is malformed");
    }
    if (savedViewIds.has(view.id)) fail(`duplicate saved view ${view.id}`);
    savedViewIds.add(view.id);
    let name = "";
    try { name = normalizeViewName(view.name); } catch { fail(`saved view ${view.id} name is invalid`); }
    if (name !== view.name) fail(`saved view ${view.id} name is not normalized`);
    const foldedName = foldSavedViewName(name);
    if (savedViewNames.has(foldedName)) fail(`duplicate saved view name ${name}`);
    savedViewNames.add(foldedName);
    for (const field of ["contentType", "readingState", "tagId", "sort"] as const) {
      if (typeof view[field] !== "string") fail(`saved view ${view.id} field ${field} is not a string`);
    }
    if (view.contentType !== "" && !VIEW_CONTENT_TYPES.has(view.contentType)) {
      fail(`saved view ${view.id} contentType is invalid`);
    }
    if (view.readingState !== "" && !VIEW_READING_STATES.has(view.readingState)) {
      fail(`saved view ${view.id} readingState is invalid`);
    }
    if (view.sort !== "newest" && view.sort !== "oldest") fail(`saved view ${view.id} sort is invalid`);
    // Legacy saved views intentionally have no tag foreign key. A deleted tag
    // leaves an orphaned filter that matches no items; saving that filter on
    // a view requires the tag to exist, but opening old state must still work.
    if (view.tagId !== "" && !view.tagId.startsWith("tg_")) fail(`saved view ${view.id} tagId is malformed`);
    for (const field of ["createdAtMs", "updatedAtMs"] as const) {
      if (!isInt(view[field])) fail(`saved view ${view.id} field ${field} is not an integer`);
    }
    if (view.pinnedAtMs !== null && !isInt(view.pinnedAtMs)) fail(`saved view ${view.id} pinnedAtMs is invalid`);
  }

  const recommendations = state.readingRecommendations ?? [];
  if (!Array.isArray(recommendations)) fail("readingRecommendations is not an array");
  const recommendationIds = new Set<string>();
  const contentIds = new Set(state.items.map((item) => item.id));
  const knownTaskIds = new Set(state.agentTasks.map((task) => task.id));
  for (const recommendation of recommendations) {
    if (!isRecord(recommendation) || typeof recommendation.id !== "string" || !recommendation.id.startsWith("rc_")) {
      fail("reading recommendation id is malformed");
    }
    if (recommendationIds.has(recommendation.id)) fail(`duplicate reading recommendation ${recommendation.id}`);
    recommendationIds.add(recommendation.id);
    if (typeof recommendation.contentId !== "string" || !contentIds.has(recommendation.contentId)) {
      fail(`reading recommendation ${recommendation.id} references a missing item`);
    }
    if (typeof recommendation.taskId !== "string" || !knownTaskIds.has(recommendation.taskId)) {
      fail(`reading recommendation ${recommendation.id} references a missing task`);
    }
    if (typeof recommendation.reason !== "string") fail(`reading recommendation ${recommendation.id} reason is not a string`);
    if (recommendation.status !== "suggested" && recommendation.status !== "dismissed") {
      fail(`reading recommendation ${recommendation.id} status is invalid`);
    }
    if (!isInt(recommendation.createdAtMs)) fail(`reading recommendation ${recommendation.id} createdAtMs is invalid`);
    if (recommendation.dismissedAtMs !== null && !isInt(recommendation.dismissedAtMs)) {
      fail(`reading recommendation ${recommendation.id} dismissedAtMs is invalid`);
    }
  }

  for (const tag of state.tags) {
    if (tag.taskId !== undefined && tag.taskId !== "" && !knownTaskIds.has(tag.taskId)) {
      fail(`tag ${tag.id} references a missing task`);
    }
  }
  for (const merge of state.tagMerges) {
    if (merge.taskId !== undefined && merge.taskId !== "" && !knownTaskIds.has(merge.taskId)) {
      fail(`tag merge ${merge.id} references a missing task`);
    }
  }

  const proposals = state.tagDeleteProposals ?? [];
  if (!Array.isArray(proposals)) fail("tagDeleteProposals is not an array");
  const proposalIds = new Set<string>();
  for (const proposal of proposals) {
    if (!isRecord(proposal) || typeof proposal.id !== "string" || !proposal.id.startsWith("dp_")) {
      fail("tag delete proposal id is malformed");
    }
    if (proposalIds.has(proposal.id)) fail(`duplicate tag delete proposal ${proposal.id}`);
    proposalIds.add(proposal.id);
    if (typeof proposal.taskId !== "string" || !knownTaskIds.has(proposal.taskId)) {
      fail(`tag delete proposal ${proposal.id} references a missing task`);
    }
    if (typeof proposal.tagId !== "string" || typeof proposal.tagName !== "string" || typeof proposal.reason !== "string") {
      fail(`tag delete proposal ${proposal.id} has a malformed field`);
    }
    if (proposal.requestedName !== undefined && typeof proposal.requestedName !== "string") {
      fail(`tag delete proposal ${proposal.id} requestedName is not a string`);
    }
    if (!isInt(proposal.createdAtMs)) fail(`tag delete proposal ${proposal.id} createdAtMs is invalid`);
    if (proposal.resolvedAtMs !== null && !isInt(proposal.resolvedAtMs)) {
      fail(`tag delete proposal ${proposal.id} resolvedAtMs is invalid`);
    }
  }

  const settingKeys = new Set<string>();
  for (const setting of state.settings) {
    if (!isRecord(setting) || typeof setting.key !== "string" || setting.key.trim() === "") {
      fail("setting key is empty or malformed");
    }
    if (settingKeys.has(setting.key)) fail(`duplicate setting ${setting.key}`);
    settingKeys.add(setting.key);
    if (typeof setting.value !== "string" || !isInt(setting.updatedAtMs)) {
      fail(`setting ${setting.key} is malformed`);
    }
  }
}

export type Transactor = <T>(
  mutator: (draft: LibraryStateV1) => T | Promise<T>,
) => Promise<T>;

export class GenerationStore {
  readonly dataDir: string;
  private generation0State: LibraryStateV1 = emptyLibraryState();
  private current: LibraryStateV1 = this.generation0State;
  private opened = false;
  private openPromise: Promise<LibraryStateV1> | null = null;
  private openInfoValue: GenerationStoreOpenInfo | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    if (dataDir === "" || !dataDir.startsWith("/")) {
      throw CoreError.invalid("data directory must be an absolute path");
    }
    if (dataDir.split("/").includes("..")) {
      throw CoreError.invalid("data directory may not contain ..");
    }
    this.dataDir = dataDir;
  }

  get state(): LibraryStateV1 {
    return this.current;
  }

  get generation(): number {
    return this.current.generation;
  }

  get openInfo(): GenerationStoreOpenInfo | null {
    return this.openInfoValue;
  }

  get durability(): typeof STORE_DURABILITY {
    return STORE_DURABILITY;
  }

  private get generationsDir(): string {
    return `${this.dataDir}/generations`;
  }

  private get currentPath(): string {
    return `${this.dataDir}/current.json`;
  }

  private blobPath(hash: string): string {
    if (!/^[0-9a-f]{64}$/.test(hash)) {
      throw CoreError.invalid("invalid blob hash");
    }
    return `${this.dataDir}/blobs/sha256/${hash.slice(0, 2)}/${hash.slice(2)}`;
  }

  private async atomicWrite(path: string, text: string): Promise<void> {
    const temporary = `${path}.tmp-${uniqueSuffix()}`;
    await writeFile(temporary, text);
    await rename(temporary, path);
  }

  private async readGeneration(generation: number): Promise<LibraryStateV1 | null> {
    let text: string;
    try {
      text = await readFile(
        `${this.generationsDir}/${generationDirName(generation)}/state.json`,
        "utf8",
      );
    } catch {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
    if (isRecord(parsed) && typeof parsed.schemaVersion === "number" && parsed.schemaVersion > SCHEMA_VERSION) {
      throw new CoreError(
        "newer_schema",
        `library schema ${parsed.schemaVersion} is newer than ${SCHEMA_VERSION}`,
      );
    }
    if (!isRecord(parsed) || parsed.schemaVersion !== SCHEMA_VERSION || parsed.generation !== generation) {
      return null;
    }
    const state = parsed as unknown as LibraryStateV1;
    try {
      validateLibraryState(state);
    } catch {
      return null;
    }
    return state;
  }

  async open(): Promise<LibraryStateV1> {
    if (this.opened) return this.current;
    if (this.openPromise !== null) return this.openPromise;
    const opening = this.performOpen();
    this.openPromise = opening;
    try {
      return await opening;
    } catch (error) {
      if (this.openPromise === opening) this.openPromise = null;
      throw error;
    }
  }

  private async performOpen(): Promise<LibraryStateV1> {
    await mkdir(`${this.dataDir}/blobs/tmp`, { recursive: true });
    await mkdir(this.generationsDir, { recursive: true });

    const pointerExists = await exists(this.currentPath);
    let pointedGeneration: number | null = null;
    if (pointerExists) {
      try {
        const pointerText = await readFile(this.currentPath, "utf8");
        const pointer: unknown = JSON.parse(pointerText);
        if (
          isRecord(pointer) &&
          typeof pointer.schemaVersion === "number" &&
          pointer.schemaVersion > SCHEMA_VERSION
        ) {
          throw new CoreError(
            "newer_schema",
            `library schema ${pointer.schemaVersion} is newer than ${SCHEMA_VERSION}`,
          );
        }
        if (
          isRecord(pointer) &&
          pointer.schemaVersion === SCHEMA_VERSION &&
          isInt(pointer.generation) &&
          pointer.generation >= 0
        ) {
          pointedGeneration = pointer.generation;
          const pointed = await this.readGeneration(pointer.generation);
          if (pointed) {
            this.current = pointed;
            this.opened = true;
            this.openInfoValue = {
              mode: "clean",
              generation: pointed.generation,
              recoveryGeneration: null,
              pointedGeneration,
            };
            return this.current;
          }
        }
      } catch (error) {
        if (error instanceof CoreError) throw error;
      }
    }

    const entries = await readdir(this.generationsDir).catch(() => [] as string[]);
    const generations = entries
      .filter((entry) => /^\d+$/.test(entry))
      .map((entry) => Number(entry))
      .sort((a, b) => b - a);
    for (const generation of generations) {
      const state = await this.readGeneration(generation);
      if (state) {
        await this.atomicWrite(
          this.currentPath,
          JSON.stringify({ schemaVersion: SCHEMA_VERSION, generation }),
        );
        this.current = state;
        this.opened = true;
        this.openInfoValue = {
          mode: "recovered",
          generation: state.generation,
          recoveryGeneration: state.generation,
          pointedGeneration,
        };
        return this.current;
      }
    }
    if (pointerExists || generations.length > 0) {
      throw CoreError.store(
        "no valid library generation found; refusing to open empty over an existing pointer or generations",
      );
    }
    this.current = emptyLibraryState();
    this.opened = true;
    this.openInfoValue = {
      mode: "new",
      generation: 0,
      recoveryGeneration: null,
      pointedGeneration: null,
    };
    return this.current;
  }

  private async pruneGenerations(currentGeneration: number): Promise<void> {
    const entries = await readdir(this.generationsDir).catch(() => [] as string[]);
    const generations = entries
      .filter((entry) => /^\d+$/.test(entry))
      .map((entry) => Number(entry));
    const removable = generations.filter(
      (generation) =>
        generation !== currentGeneration &&
        !(GENERATION_RETENTION > 1 && generation === currentGeneration - 1),
    );
    for (const generation of removable) {
      const directory = `${this.generationsDir}/${generationDirName(generation)}`;
      const names = await readdir(directory).catch(() => null);
      if (names === null) continue;
      for (const name of names) {
        await unlink(`${directory}/${name}`);
      }
      await rmdir(directory);
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async transact<T>(mutator: (draft: LibraryStateV1) => T | Promise<T>): Promise<T> {
    if (!this.opened) {
      throw CoreError.invalid("ReaderCore.open must succeed before other calls");
    }
    return this.enqueue(async () => {
      const draft = JSON.parse(JSON.stringify(this.current)) as LibraryStateV1;
      draft.generation = this.current.generation + 1;
      const result = await mutator(draft);
      validateLibraryState(draft);
      const directory = `${this.generationsDir}/${generationDirName(draft.generation)}`;
      await mkdir(directory, { recursive: true });
      const temporary = `${directory}/state.json.tmp-${uniqueSuffix()}`;
      await writeFile(temporary, JSON.stringify(draft));
      await rename(temporary, `${directory}/state.json`);
      await this.atomicWrite(
        this.currentPath,
        JSON.stringify({ schemaVersion: SCHEMA_VERSION, generation: draft.generation }),
      );
      this.current = draft;
      await this.pruneGenerations(draft.generation).catch(() => undefined);
      return result;
    });
  }

  async putBlob(bytes: Uint8Array, mediaType: string): Promise<BlobRef> {
    const hash = sha256Hex(bytes);
    const path = this.blobPath(hash);
    const parent = path.slice(0, path.lastIndexOf("/"));
    await mkdir(parent, { recursive: true });
    await mkdir(`${this.dataDir}/blobs/tmp`, { recursive: true });
    if (!(await exists(path))) {
      const temporary = `${this.dataDir}/blobs/tmp/${hash}-${uniqueSuffix()}`;
      await writeFile(temporary, bytes);
      if (await exists(path)) {
        await unlink(temporary);
      } else {
        await rename(temporary, path);
      }
    }
    const stored = await readFile(path);
    if (sha256Hex(stored) !== hash) {
      throw CoreError.store("blob hash verification failed");
    }
    return { hash, size: bytes.length, mediaType };
  }

  async blobBytes(hash: string): Promise<Uint8Array> {
    const path = this.blobPath(hash);
    return readFile(path);
  }

  async blobText(hash: string): Promise<string> {
    const bytes = await this.blobBytes(hash);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw CoreError.store(`normalized blob is not UTF-8: ${message}`);
    }
  }
}
