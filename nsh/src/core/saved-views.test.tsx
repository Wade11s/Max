import { expect, test } from "nsh/test";
import { ReaderService } from "./service";
import { GenerationStore, validateLibraryState } from "./store";
import { isolatedTestRoot } from "./test-fixtures";
import { CoreError, emptyLibraryState, parseSavedViewId, type ContentItem } from "./types";

async function openService(root: string, nowRef: { now: number }): Promise<ReaderService> {
  const service = new ReaderService({ nowMs: () => nowRef.now });
  await service.open(root);
  return service;
}

test("saved views normalize, create, update by name, pin, reorder and persist", async () => {
  const root = isolatedTestRoot("saved-views-life");
  const now = { now: 1_700_000_000_000 };
  const service = await openService(root, now);
  const created = await service.saveSavedView({ name: "  Deep   reads  ", contentType: "paper", readingState: "reading" });
  expect(created.created).toBe(true);
  expect(created.view.id.startsWith("sv_")).toBe(true);
  expect(created.view.name).toBe("Deep reads");
  expect(created.view.sort).toBe("newest");
  now.now += 1000;
  const second = await service.saveSavedView({ name: "Later", sort: "oldest" });
  expect((await service.listSavedViews()).map((view) => view.id)).toEqual([second.view.id, created.view.id]);
  now.now += 1000;
  const updated = await service.saveSavedView({ name: "deep READS", contentType: "blog", readingState: "finished", sort: "oldest" });
  expect(updated.created).toBe(false);
  expect(updated.view.id).toBe(created.view.id);
  expect(updated.view.name).toBe("deep READS");
  expect(updated.view.contentType).toBe("blog");
  expect(updated.view.sort).toBe("oldest");
  now.now += 1000;
  const pinned = await service.setSavedViewPinned({ id: created.view.id, pinned: true });
  expect(pinned.pinnedAtMs).toBe(now.now);
  expect((await service.listSavedViews())[0]?.id).toBe(created.view.id);
  const reopened = await openService(root, now);
  expect((await reopened.listSavedViews())[0]?.name).toBe("deep READS");
  now.now += 1000;
  const unpinned = await reopened.setSavedViewPinned({ id: created.view.id, pinned: false });
  expect(unpinned.pinnedAtMs).toBeNull();
  await reopened.deleteSavedView({ id: second.view.id });
  expect((await reopened.listSavedViews()).map((view) => view.id)).toEqual([created.view.id]);
});

test("saved views reject name collisions and invalid filters without writes", async () => {
  const root = isolatedTestRoot("saved-views-guards");
  const now = { now: 42 };
  const service = await openService(root, now);
  const first = await service.saveSavedView({ name: "Research" });
  await service.saveSavedView({ name: "Other" });
  await expect(service.saveSavedView({ id: first.view.id, name: "other" })).rejects.toMatchObject({ code: "conflict" });
  await expect(service.saveSavedView({ name: "bad", contentType: "video" })).rejects.toMatchObject({ code: "invalid" });
  await expect(service.saveSavedView({ name: "bad", readingState: "paused" })).rejects.toMatchObject({ code: "invalid" });
  await expect(service.saveSavedView({ name: "bad", sort: "title" })).rejects.toMatchObject({ code: "invalid" });
  await expect(service.saveSavedView({ name: "bad", tagId: "tg_missing00000000000001" })).rejects.toMatchObject({ code: "not_found" });
  await expect(service.saveSavedView({ name: "   " })).rejects.toMatchObject({ code: "invalid" });
  await expect(service.saveSavedView({ name: "x".repeat(61) })).rejects.toMatchObject({ code: "invalid" });
  await expect(service.setSavedViewPinned({ id: "sv_missing00000000000001", pinned: true })).rejects.toMatchObject({ code: "not_found" });
  await expect(service.deleteSavedView({ id: "sv_missing00000000000001" })).rejects.toMatchObject({ code: "not_found" });
  expect((await service.listSavedViews()).map((view) => view.name).sort()).toEqual(["Other", "Research"]);
});

test("saved view names use SQLite-compatible ASCII case folding", async () => {
  const root = isolatedTestRoot("saved-views-fold");
  const service = await openService(root, { now: 50 });
  await service.saveSavedView({ name: "Ä" });
  const other = await service.saveSavedView({ name: "ä" });
  expect(other.created).toBe(true);
  expect((await service.listSavedViews()).length).toBe(2);
});

test("settings upsert durably and reject empty keys", async () => {
  const root = isolatedTestRoot("settings");
  const now = { now: 100 };
  const service = await openService(root, now);
  await service.putSetting({ key: "review.stale_days", value: "30" });
  now.now = 200;
  const updated = await service.putSetting({ key: "review.stale_days", value: "45" });
  expect(updated.updatedAtMs).toBe(200);
  expect((await service.listSettings()).length).toBe(1);
  await expect(service.putSetting({ key: " ", value: "bad" })).rejects.toMatchObject({ code: "invalid" });
  const reopened = await openService(root, now);
  expect(await reopened.listSettings()).toEqual([{ key: "review.stale_days", value: "45", updatedAtMs: 200 }]);
});

test("saved views filter and sort library items including exact tag assignments", async () => {
  const root = isolatedTestRoot("saved-views-items");
  const store = new GenerationStore(root);
  await store.open();
  await store.transact((draft) => {
    const fixtures = [
      ["ci_viewitem0000000000001", "paper", "reading", 100],
      ["ci_viewitem0000000000002", "paper", "unread", 200],
      ["ci_viewitem0000000000003", "blog", "reading", 300],
    ] as const;
    for (const [id, contentType, readingState, acquiredAtMs] of fixtures) {
      const item: ContentItem = {
        id, title: id, author: "", source: "", canonicalUrl: `https://example.com/${id}`,
        contentType, currentVersionId: "", readingState, completionKind: "", progressBps: 0,
        acquiredAtMs, updatedAtMs: acquiredAtMs, lastOpenedAtMs: null, completedAtMs: null,
        archivedAtMs: null, shortlistedAtMs: null, triagedAtMs: null, plannedForMs: null,
      };
      draft.items.push(item);
    }
  });
  const service = await openService(root, { now: 400 });
  const tag = await service.createTag({ name: "research", origin: "human" });
  await service.assignTag({ tagId: tag.tag.id, resourceId: "ci_viewitem0000000000001", origin: "human" });
  await service.assignTag({ tagId: tag.tag.id, resourceId: "ci_viewitem0000000000002", origin: "human" });
  const view = await service.saveSavedView({ name: "Papers", contentType: "paper", tagId: tag.tag.id, sort: "oldest" });
  expect((await service.listItems(view.view.id)).map((item) => item.id)).toEqual([
    "ci_viewitem0000000000001", "ci_viewitem0000000000002",
  ]);
  await service.saveSavedView({ id: view.view.id, name: "Papers", contentType: "paper", readingState: "reading", sort: "newest" });
  expect((await service.listItems(view.view.id)).map((item) => item.id)).toEqual(["ci_viewitem0000000000001"]);
  expect((await service.listItems({ contentType: "paper", sort: "oldest" })).map((item) => item.id)).toEqual([
    "ci_viewitem0000000000001", "ci_viewitem0000000000002",
  ]);
  expect((await service.listItems({ tagId: tag.tag.id, readingState: "unread" })).map((item) => item.id)).toEqual([
    "ci_viewitem0000000000002",
  ]);
  await expect(service.listItems("sv_missing00000000000001")).rejects.toMatchObject({ code: "not_found" });
});

test("library query is ephemeral and never enters the saved-view shape", async () => {
  const root = isolatedTestRoot("saved-views-query");
  const store = new GenerationStore(root);
  await store.open();
  await store.transact((draft) => {
    for (const [id, title, acquiredAtMs] of [
      ["ci_queryview000000000001", "Alpha paper", 100],
      ["ci_queryview000000000002", "Beta paper", 200],
    ] as const) {
      const item: ContentItem = {
        id, title, author: "", source: "", canonicalUrl: `https://example.com/${id}`,
        contentType: "paper", currentVersionId: "", readingState: "unread", completionKind: "", progressBps: 0,
        acquiredAtMs, updatedAtMs: acquiredAtMs, lastOpenedAtMs: null, completedAtMs: null,
        archivedAtMs: null, shortlistedAtMs: null, triagedAtMs: null, plannedForMs: null,
      };
      draft.items.push(item);
    }
  });
  const service = await openService(root, { now: 300 });
  const view = await service.saveSavedView({ name: "Papers", contentType: "paper", sort: "oldest" });
  expect((await service.listItems(view.view.id)).map((item) => item.id)).toEqual([
    "ci_queryview000000000001", "ci_queryview000000000002",
  ]);
  expect(
    (await service.listItems({ savedViewId: view.view.id, query: "alpha", sort: "oldest" })).map((item) => item.id),
  ).toEqual(["ci_queryview000000000001"]);
  const [stored] = await service.listSavedViews();
  expect(Object.keys(stored).sort()).toEqual([
    "contentType", "createdAtMs", "id", "name", "pinnedAtMs", "readingState", "sort", "tagId", "updatedAtMs",
  ]);
  const reopened = await openService(root, { now: 400 });
  expect((await reopened.listSavedViews()).map((candidate) => candidate.id)).toEqual([view.view.id]);
  expect((await reopened.listItems(view.view.id)).length).toBe(2);
});

test("state validation rejects malformed saved views and duplicate settings", async () => {
  const state = emptyLibraryState();
  state.savedViews.push({
    id: parseSavedViewId("sv_invalid000000000000001"),
    name: "  not normalized ",
    contentType: "blog",
    readingState: "unread",
    tagId: "",
    sort: "newest",
    pinnedAtMs: null,
    createdAtMs: 1,
    updatedAtMs: 1,
  });
  expect(() => validateLibraryState(state)).toThrow(CoreError);
  state.savedViews = [];
  state.settings.push(
    { key: "same", value: "1", updatedAtMs: 1 },
    { key: "same", value: "2", updatedAtMs: 2 },
  );
  expect(() => validateLibraryState(state)).toThrow("duplicate setting");
});

test("agent disclosure and defaults are durable and explicit", async () => {
  const root = isolatedTestRoot("agent-settings");
  const service = await openService(root, { now: 500 });
  expect(await service.agentSettings()).toEqual({
    acknowledged: false,
    provider: "magpie",
    defaultSummarize: "pi",
    defaultChat: "pi",
    defaultRelations: "pi",
  });
  await expect(service.acknowledgeAgentProvider(false)).rejects.toMatchObject({ code: "invalid" });
  expect((await service.agentSettings()).acknowledged).toBe(false);
  await service.acknowledgeAgentProvider(true);
  await service.setDefaultAgent({ kind: "chat", agentId: "fx" });
  await expect(service.setDefaultAgent({ kind: "chat", agentId: "other" })).rejects.toMatchObject({ code: "invalid" });
  const reopened = await openService(root, { now: 600 });
  expect(await reopened.agentSettings()).toEqual({
    acknowledged: true,
    provider: "magpie",
    defaultSummarize: "pi",
    defaultChat: "fx",
    defaultRelations: "pi",
  });
});

test("deleting a tag preserves its orphaned saved-view filter like legacy", async () => {
  const root = isolatedTestRoot("saved-view-orphan-tag");
  const store = new GenerationStore(root);
  await store.open();
  await store.transact((draft) => {
    draft.items.push({
      id: "ci_orphanview00000000001", title: "Tagged", author: "", source: "",
      canonicalUrl: "https://example.com/tagged", contentType: "blog", currentVersionId: "",
      readingState: "unread", completionKind: "", progressBps: 0, acquiredAtMs: 1,
      updatedAtMs: 1, lastOpenedAtMs: null, completedAtMs: null, archivedAtMs: null,
      shortlistedAtMs: null, triagedAtMs: null, plannedForMs: null,
    });
  });
  const service = await openService(root, { now: 10 });
  const tag = await service.createTag({ name: "temporary", origin: "human" });
  await service.assignTag({ tagId: tag.tag.id, resourceId: "ci_orphanview00000000001", origin: "human" });
  const view = await service.saveSavedView({ name: "Orphaned", tagId: tag.tag.id });
  expect((await service.listItems(view.view.id)).length).toBe(1);
  await service.deleteTag({ tagId: tag.tag.id, confirmed: true });
  expect((await service.listSavedViews())[0]?.tagId).toBe(tag.tag.id);
  expect((await service.listItems(view.view.id)).length).toBe(0);
  const reopened = await openService(root, { now: 20 });
  expect((await reopened.listSavedViews()).length).toBe(1);
});

test("Today applies a valid stored stale threshold and falls back safely", async () => {
  const root = isolatedTestRoot("stale-days");
  const service = await openService(root, { now: 700 });
  expect((await service.todaySnapshot()).staleDays).toBe(30);
  await service.putSetting({ key: "review.stale_days", value: "45" });
  expect((await service.todaySnapshot()).staleDays).toBe(45);
  await service.setStaleDays(365);
  expect((await service.todaySnapshot()).staleDays).toBe(365);
  await expect(service.setStaleDays(0)).rejects.toMatchObject({ code: "invalid" });
  await expect(service.setStaleDays(366)).rejects.toMatchObject({ code: "invalid" });
  await service.putSetting({ key: "review.stale_days", value: "not-a-number" });
  expect((await service.todaySnapshot()).staleDays).toBe(30);
});
