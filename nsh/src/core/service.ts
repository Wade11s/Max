import { GenerationStore, SCHEMA_VERSION, STORE_DURABILITY } from "./store";
import {
  blockAnchor,
  canonicalize,
  extractHtml,
  extractPdf,
  fetchDefault,
  FETCH_USER_AGENT,
  type Canonical,
  type Fetcher,
} from "./ingest";
import {
  CoreError,
  newBlockId,
  newContentId,
  newResourceId,
  newTaskId,
  newEventId,
  newVersionId,
  newRuneRange,
  nowMs,
  parseContentId,
  parseVersionId,
  parseBlockId,
  runeArray,
  runeCount,
  sliceRuneArray,
  type AgentCitationInput,
  type CaptureOutcome,
  type CitationAnchor,
  type ContentVersion,
  type Document,
  type ItemSummary,
  type LibraryStateV1,
  type OpenReport,
  type ReaderSnapshot,
  type ReadingCommandInput,
  type SelectionInput,
  type SelectionOutcome,
} from "./types";

export type ReaderServiceOptions = {
  fetcher?: Fetcher;
  nowMs?: () => number;
};

const MAX_LIST_ITEMS = 30;
const MAX_SNAPSHOT_BLOCKS = 120;
const MAX_ANCHORS = 50;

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
    const version = state.versions.find((candidate) => candidate.id === item.currentVersionId);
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
      normalizedSize: version ? version.normalizedSize : 0,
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

  private latestSucceededVersion(
    state: LibraryStateV1,
    itemId: string,
  ): ContentVersion {
    const candidates = state.versions
      .filter((version) => version.contentId === itemId && version.state === "succeeded")
      .sort((a, b) => b.ordinal - a.ordinal || (a.id < b.id ? 1 : -1));
    if (candidates.length === 0) throw CoreError.notFound("no successful version");
    return candidates[0];
  }

  private currentVersion(
    state: LibraryStateV1,
    item: LibraryStateV1["items"][number],
  ): ContentVersion {
    if (item.currentVersionId === "") {
      return this.latestSucceededVersion(state, item.id);
    }
    return this.findVersion(state, item.currentVersionId);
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

  async listItems(): Promise<ItemSummary[]> {
    this.requireStore();
    const state = this.state();
    return [...state.items]
      .sort((a, b) => b.acquiredAtMs - a.acquiredAtMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, MAX_LIST_ITEMS)
      .map((item) => this.itemSummary(state, item));
  }

  private async duplicateOutcome(itemId: string): Promise<CaptureOutcome> {
    const state = this.state();
    const item = this.findItem(state, itemId);
    const version = this.currentVersion(state, item);
    const normalized = await this.requireStore().blobText(version.normalizedHash);
    return {
      item: this.itemSummary(state, item),
      versionId: version.id,
      ordinal: version.ordinal,
      duplicate: true,
      normalizedHash: version.normalizedHash,
      normalizedChars: runeCount(normalized),
      invalidations: ["items", `reader:${itemId}`],
    };
  }

  async captureUrl(rawUrl: string): Promise<CaptureOutcome> {
    this.requireStore();
    return this.enqueue(async () => {
      const canonical = canonicalize(rawUrl);
      const existing = this.findItemByCanonical(this.state(), canonical);
      if (existing !== null) return this.duplicateOutcome(existing);
      return this.captureCanonicalUrl(canonical, false);
    });
  }

  async retryVersion(itemId: string): Promise<CaptureOutcome> {
    this.requireStore();
    parseContentId(itemId);
    return this.enqueue(async () => {
      const item = this.findItem(this.state(), itemId);
      if (item.canonicalUrl === "") {
        throw CoreError.invalid("this item has no URL to retry");
      }
      const canonical = canonicalize(item.canonicalUrl);
      return this.captureCanonicalUrl(canonical, true);
    });
  }

  private async captureCanonicalUrl(
    canonical: Canonical,
    forceNewVersion: boolean,
  ): Promise<CaptureOutcome> {
    const fetched = await this.fetcher(canonical.fetchUrl, FETCH_USER_AGENT);
    let finalCanonical: Canonical;
    try {
      finalCanonical = canonicalize(fetched.finalUrl);
    } catch {
      finalCanonical = canonical;
    }
    const mergedAliases = [
      ...new Set([...finalCanonical.aliases, ...canonical.aliases, canonical.url]),
    ].sort();
    finalCanonical = { ...finalCanonical, aliases: mergedAliases };
    const isPdf =
      fetched.mediaType.toLowerCase() === "application/pdf" ||
      (fetched.bytes[0] === 0x25 &&
        fetched.bytes[1] === 0x50 &&
        fetched.bytes[2] === 0x44 &&
        fetched.bytes[3] === 0x46);
    const now = this.clock();
    const document = isPdf
      ? await extractPdf(fetched.bytes, finalCanonical.contentType, finalCanonical.fetchUrl, now)
      : extractHtml(fetched.bytes, finalCanonical.fetchUrl, finalCanonical.contentType, now);
    return this.storeDocument(finalCanonical, fetched.bytes, document, forceNewVersion);
  }

  async capturePdf(bytes: Uint8Array, fileName: string): Promise<CaptureOutcome> {
    this.requireStore();
    return this.enqueue(async () => {
      const now = this.clock();
      const document = await extractPdf(bytes, "paper", "", now);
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
        canonical.url === "" ? null : this.findItemByCanonical(draft, canonical);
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
    const version = this.currentVersion(state, item);
    const normalized = await this.requireStore().blobText(version.normalizedHash);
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
      normalizedHash: version.normalizedHash,
      blocks,
      passages,
      agentCitations,
      hasMoreBlocks,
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
    if (input.action !== "open") {
      throw CoreError.notImplemented(
        "readingCommand(" + input.action + ") is not implemented in the pure TypeScript slice 1 service",
      );
    }
    return this.enqueue(async () => {
      const now = this.clock();
      await this.requireStore().transact((draft) => {
        const item = this.findItem(draft, input.itemId);
        if (item.readingState === "unread") item.readingState = "reading";
        item.lastOpenedAtMs = now;
        if (item.triagedAtMs === null) item.triagedAtMs = now;
        item.updatedAtMs = now;
        draft.readingEvents.push({
          id: newEventId(),
          contentId: item.id,
          kind: "open",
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
}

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
