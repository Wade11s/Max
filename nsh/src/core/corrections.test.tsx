import { expect, test } from "nsh/test";
import { mkdir, readdir, rmdir, unlink, writeFile } from "fs/promises";
import { sha256TextHex } from "./hash";
import {
  fetchDefault,
  MAX_CAPTURE_BYTES,
  MAX_REDIRECTS,
} from "./ingest";
import { ReaderService } from "./service";
import {
  GenerationStore,
  GENERATION_RETENTION,
  validateLibraryState,
} from "./store";
import { isolatedTestRoot } from "./test-fixtures";
import {
  CoreError,
  emptyLibraryState,
  type ContentItem,
  type LibraryStateV1,
} from "./types";

function captureError(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

function sampleItem(id: string): ContentItem {
  return {
    id,
    title: "Correction fixture",
    author: "",
    source: "",
    canonicalUrl: "https://example.com/corrections",
    contentType: "blog",
    currentVersionId: "",
    readingState: "unread",
    completionKind: "",
    progressBps: 0,
    acquiredAtMs: 1,
    updatedAtMs: 1,
    lastOpenedAtMs: null,
    completedAtMs: null,
    archivedAtMs: null,
    shortlistedAtMs: null,
    triagedAtMs: null,
    plannedForMs: null,
  };
}

test("test roots require an explicit MAX_READER_DATA_DIR", () => {
  expect(() => isolatedTestRoot("empty", "")).toThrow("MAX_READER_DATA_DIR");
  expect(() => isolatedTestRoot("relative", "relative/path")).toThrow(
    "absolute path",
  );
});

test("a dangling pointer with no generations fails closed instead of opening empty", async () => {
  const root = isolatedTestRoot("dangling");
  await mkdir(`${root}/generations`, { recursive: true });
  await writeFile(
    `${root}/current.json`,
    JSON.stringify({ schemaVersion: 1, generation: 1 }),
  );
  const store = new GenerationStore(root);
  await expect(store.open()).rejects.toMatchObject({ code: "store" });
  expect(store.openInfo).toBeNull();
  expect(store.generation).toBe(0);
});

test("a corrupt pointer with no generations fails closed", async () => {
  const root = isolatedTestRoot("corrupt-pointer");
  await mkdir(`${root}/generations`, { recursive: true });
  await writeFile(`${root}/current.json`, "{broken");
  const store = new GenerationStore(root);
  await expect(store.open()).rejects.toMatchObject({ code: "store" });
});

test("an invalid only generation fails closed", async () => {
  const root = isolatedTestRoot("invalid-generation");
  await mkdir(`${root}/generations/00000001`, { recursive: true });
  await writeFile(`${root}/generations/00000001/state.json`, "{broken");
  const store = new GenerationStore(root);
  await expect(store.open()).rejects.toMatchObject({ code: "store" });
});

test("new, clean, and recovered opens are distinguishable", async () => {
  const root = isolatedTestRoot("open-modes");
  const fresh = new GenerationStore(root);
  await fresh.open();
  expect(fresh.openInfo).toEqual({
    mode: "new",
    generation: 0,
    recoveryGeneration: null,
    pointedGeneration: null,
  });
  await fresh.transact((draft) => {
    draft.items.push(sampleItem("ci_openmodes000000000001"));
  });

  const clean = new GenerationStore(root);
  await clean.open();
  expect(clean.openInfo).toEqual({
    mode: "clean",
    generation: 1,
    recoveryGeneration: null,
    pointedGeneration: 1,
  });

  await writeFile(`${root}/current.json`, "{broken");
  const recovered = new GenerationStore(root);
  await recovered.open();
  expect(recovered.openInfo).toEqual({
    mode: "recovered",
    generation: 1,
    recoveryGeneration: 1,
    pointedGeneration: null,
  });
  expect(recovered.state.items.length).toBe(1);
  expect(recovered.durability).toBe("rename-only");

  const service = new ReaderService();
  const report = await service.open(root);
  expect(report.mode).toBe("clean");
  expect(report.integrity).toBe("ok");
  expect(report.recoveryGeneration).toBeNull();
  expect(report.durability).toBe("rename-only");
});

test("generation retention keeps current and predecessor, then recovers to predecessor", async () => {
  const root = isolatedTestRoot("retention");
  const store = new GenerationStore(root);
  await store.open();
  for (let index = 1; index <= 6; index++) {
    await store.transact((draft) => {
      draft.items.push(
        sampleItem(`ci_retention${String(index).padStart(16, "0")}`),
      );
    });
  }
  expect(store.generation).toBe(6);
  const retained = (await readdir(`${root}/generations`)).sort();
  expect(retained.length).toBeLessThanOrEqual(GENERATION_RETENTION);
  expect(retained).toEqual(["00000005", "00000006"]);

  await writeFile(`${root}/generations/00000006/state.json`, "{broken");
  await writeFile(`${root}/current.json`, "{broken");
  const recovered = new GenerationStore(root);
  await recovered.open();
  expect(recovered.generation).toBe(5);
  expect(recovered.state.items.length).toBe(5);
  expect(recovered.openInfo?.recoveryGeneration).toBe(5);
});

test("service open is single-flight and rejects conflicting directories", async () => {
  const dirA = isolatedTestRoot("service-a");
  const dirB = isolatedTestRoot("service-b");
  const service = new ReaderService();
  const openingA = service.open(dirA);
  const openingB = service.open(dirB);
  await expect(openingB).rejects.toMatchObject({ code: "conflict" });
  const reportA = await openingA;
  expect(reportA.mode).toBe("new");
  expect(reportA.durability).toBe("rename-only");
  expect(await service.open(dirA)).toBe(reportA);
  await expect(service.open(dirB)).rejects.toMatchObject({ code: "conflict" });
  expect(service.isOpen).toBe(true);

  const dirC = isolatedTestRoot("service-c");
  const other = new ReaderService();
  const [first, second] = await Promise.all([
    other.open(dirC),
    other.open(dirC),
  ]);
  expect(first).toBe(second);
});

function validatorBase(): LibraryStateV1 {
  const state = emptyLibraryState();
  state.generation = 1;
  state.items.push({
    ...sampleItem("ci_validator000000000001"),
    currentVersionId: "cv_validator000000000001",
  });
  state.versions.push({
    id: "cv_validator000000000001",
    contentId: "ci_validator000000000001",
    ordinal: 1,
    state: "succeeded",
    originalHash: sha256TextHex("original"),
    originalSize: 8,
    originalMediaType: "text/html",
    normalizedHash: sha256TextHex("normalized"),
    normalizedSize: 10,
    normalizedMediaType: "text/plain",
    parser: "fixture",
    sanitizer: "nfc-text/v1",
    retrieval: "{}",
    aliases: [],
    createdAtMs: 1,
    finalizedAtMs: 1,
  });
  state.blocks.push({
    id: "tb_validator000000000001",
    versionId: "cv_validator000000000001",
    contentId: "ci_validator000000000001",
    ordinal: 0,
    kind: "paragraph",
    startRune: 0,
    endRune: 5,
    page: null,
    anchor: "html-0000-0123abcd",
  });
  return state;
}

test("validator rejects duplicate block ordinals and unknown version states", () => {
  const pending = validatorBase();
  (pending.versions[0] as unknown as { state: string }).state = "pending";
  expect(() => validateLibraryState(pending)).not.toThrow();

  const duplicate = validatorBase();
  duplicate.blocks.push({
    ...duplicate.blocks[0],
    id: "tb_validator000000000002",
  });
  const duplicateError = captureError(() => validateLibraryState(duplicate));
  expect(duplicateError instanceof CoreError).toBe(true);
  expect((duplicateError as CoreError).code).toBe("store");
  expect((duplicateError as Error).message).toContain("duplicate block ordinal");

  const badState = validatorBase();
  (badState.versions[0] as unknown as { state: string }).state = "exploded";
  const stateError = captureError(() => validateLibraryState(badState));
  expect(stateError instanceof CoreError).toBe(true);
  expect((stateError as CoreError).code).toBe("store");
  expect((stateError as Error).message).toContain("state exploded is invalid");
});

test("validator rejects non-object records with CoreError.store, not TypeError", () => {
  const cases: [string, (state: LibraryStateV1) => void][] = [
    ["passages", (s) => (s.passages as unknown[]).push(null)],
    ["agentCitations", (s) => (s.agentCitations as unknown[]).push(42)],
    ["readingEvents", (s) => (s.readingEvents as unknown[]).push("event")],
    ["todayOverrides", (s) => (s.todayOverrides as unknown[]).push(null)],
    ["notes", (s) => (s.notes as unknown[]).push(null)],
    ["noteRevisions", (s) => (s.noteRevisions as unknown[]).push([])],
    ["noteLinks", (s) => (s.noteLinks as unknown[]).push(null)],
    [
      "passage shape",
      (s) => (s.passages as unknown[]).push({ resourceId: 123 }),
    ],
    [
      "citation shape",
      (s) => (s.agentCitations as unknown[]).push({ resourceId: "rs_x" }),
    ],
  ];
  for (const [name, mutate] of cases) {
    const bad = JSON.parse(JSON.stringify(validatorBase())) as LibraryStateV1;
    mutate(bad);
    const error = captureError(() => validateLibraryState(bad));
    expect(error instanceof CoreError).toBe(true);
    expect((error as CoreError).code).toBe("store");
    expect(name.length).toBeGreaterThan(0);
  }
});

type FakeStats = { reads: number; cancelled: boolean; arrayBuffer: number };

function fakeBody(
  chunks: readonly Uint8Array[],
  stats: FakeStats,
  signal?: AbortSignal | null,
  hangAfterChunks = false,
) {
  let index = 0;
  const reader = {
    read(): Promise<{ done: boolean; value?: Uint8Array }> {
      stats.reads += 1;
      if (index < chunks.length) {
        const value = chunks[index];
        index += 1;
        return Promise.resolve({ done: false, value });
      }
      if (hangAfterChunks) {
        return new Promise((_, reject) => {
          const timer = setInterval(() => {
            if (signal?.aborted) {
              clearInterval(timer);
              reject(new Error("aborted"));
            }
          }, 5);
        });
      }
      return Promise.resolve({ done: true, value: undefined });
    },
    cancel(): Promise<void> {
      stats.cancelled = true;
      return Promise.resolve();
    },
  };
  return {
    getReader: () => reader,
    cancel(): Promise<void> {
      stats.cancelled = true;
      return Promise.resolve();
    },
  };
}

function fakeResponse(options: {
  status?: number;
  url?: string;
  headers?: Record<string, string>;
  body?: unknown;
  stats?: FakeStats;
  statusText?: string;
}): Response {
  const status = options.status ?? 200;
  const headers = new Map(
    Object.entries(options.headers ?? {}).map(([key, value]) => [
      key.toLowerCase(),
      value,
    ]),
  );
  const fake = {
    ok: status >= 200 && status < 300,
    status,
    statusText: options.statusText ?? "",
    url: options.url ?? "",
    headers: {
      get: (name: string) => headers.get(name.toLowerCase()) ?? null,
    },
    body: options.body ?? null,
    arrayBuffer(): Promise<ArrayBuffer> {
      if (options.stats) options.stats.arrayBuffer += 1;
      return Promise.resolve(new Uint8Array([65]).buffer);
    },
  };
  return fake as unknown as Response;
}

function installFetch(
  stub: (url: string, signal?: AbortSignal | null) => Promise<Response>,
): () => void {
  const original = globalThis.fetch;
  const replacement = (async (input: unknown, init?: unknown) => {
    const signal =
      (init as { signal?: AbortSignal | null } | undefined)?.signal ?? null;
    return stub(String(input), signal);
  }) as unknown as typeof fetch;
  (globalThis as unknown as { fetch: typeof fetch }).fetch = replacement;
  return () => {
    (globalThis as unknown as { fetch: typeof fetch }).fetch = original;
  };
}

test("fetch follows at most five redirects", async () => {
  const calls: string[] = [];
  const restore = installFetch(async (url) => {
    calls.push(url);
    const match = /\/r(\d+)$/.exec(url);
    const step = match ? Number(match[1]) : 0;
    if (step < MAX_REDIRECTS) {
      return fakeResponse({
        status: 302,
        headers: { location: `/r${step + 1}` },
        url,
      });
    }
    const stats: FakeStats = { reads: 0, cancelled: false, arrayBuffer: 0 };
    return fakeResponse({
      status: 200,
      url,
      headers: { "content-type": "text/plain" },
      body: fakeBody([new TextEncoder().encode("landed")], stats),
      stats,
    });
  });
  try {
    const fetched = await fetchDefault(
      "https://example.com/r0",
      "test-agent",
      5000,
    );
    expect(calls.length).toBe(MAX_REDIRECTS + 1);
    expect(fetched.finalUrl).toBe(`https://example.com/r${MAX_REDIRECTS}`);
    expect(new TextDecoder().decode(fetched.bytes)).toBe("landed");
  } finally {
    restore();
  }
});

test("fetch rejects a sixth redirect", async () => {
  let calls = 0;
  const restore = installFetch(async (url) => {
    calls += 1;
    const match = /\/r(\d+)$/.exec(url);
    const step = match ? Number(match[1]) : 0;
    return fakeResponse({
      status: 302,
      headers: { location: `/r${step + 1}` },
      url,
    });
  });
  try {
    await expect(
      fetchDefault("https://example.com/r0", "test-agent", 5000),
    ).rejects.toMatchObject({ code: "too_many_redirects" });
    expect(calls).toBe(MAX_REDIRECTS + 1);
  } finally {
    restore();
  }
});

test("fetch timeout covers reading the response body", async () => {
  const stats: FakeStats = { reads: 0, cancelled: false, arrayBuffer: 0 };
  const restore = installFetch(async (url, signal) =>
    fakeResponse({
      status: 200,
      url,
      headers: { "content-type": "text/plain" },
      body: fakeBody(
        [new TextEncoder().encode("partial")],
        stats,
        signal,
        true,
      ),
      stats,
    }),
  );
  try {
    await expect(
      fetchDefault("https://example.com/slow-body", "test-agent", 40),
    ).rejects.toMatchObject({ code: "fetch_failed" });
    expect(stats.reads).toBeGreaterThanOrEqual(2);
  } finally {
    restore();
  }
});

test("fetch rejects declared oversized bodies before reading them", async () => {
  const streamedStats: FakeStats = {
    reads: 0,
    cancelled: false,
    arrayBuffer: 0,
  };
  let restore = installFetch(async (url) =>
    fakeResponse({
      status: 200,
      url,
      headers: {
        "content-length": String(MAX_CAPTURE_BYTES + 1),
        "content-type": "text/html",
      },
      body: fakeBody([new TextEncoder().encode("small")], streamedStats),
      stats: streamedStats,
    }),
  );
  try {
    await expect(
      fetchDefault("https://example.com/huge", "test-agent", 5000),
    ).rejects.toMatchObject({ code: "too_large" });
    expect(streamedStats.reads).toBe(0);
    expect(streamedStats.arrayBuffer).toBe(0);
  } finally {
    restore();
  }

  const fallbackStats: FakeStats = {
    reads: 0,
    cancelled: false,
    arrayBuffer: 0,
  };
  restore = installFetch(async (url) =>
    fakeResponse({
      status: 200,
      url,
      headers: { "content-length": String(MAX_CAPTURE_BYTES + 1) },
      body: null,
      stats: fallbackStats,
    }),
  );
  try {
    await expect(
      fetchDefault("https://example.com/huge-fallback", "test-agent", 5000),
    ).rejects.toMatchObject({ code: "too_large" });
    expect(fallbackStats.arrayBuffer).toBe(0);
  } finally {
    restore();
  }
});

test("a dangling pointer after generation removal fails closed at the service layer", async () => {
  const root = isolatedTestRoot("service-dangling");
  const store = new GenerationStore(root);
  await store.open();
  await store.transact((draft) => {
    draft.items.push(sampleItem("ci_dangling000000000001"));
  });
  await unlink(`${root}/generations/00000001/state.json`);
  await rmdir(`${root}/generations/00000001`);
  const service = new ReaderService();
  await expect(service.open(root)).rejects.toMatchObject({ code: "store" });
  expect(service.isOpen).toBe(false);
});
