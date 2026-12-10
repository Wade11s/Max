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
  isBlockKind,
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
