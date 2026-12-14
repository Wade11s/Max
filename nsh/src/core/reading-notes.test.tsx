import { expect, test } from "nsh/test";
import { readFile } from "fs/promises";
import type { Fetched } from "./ingest";
import { ReaderService } from "./service";
import { GenerationStore } from "./store";
import {
  ARTICLE_P2,
  articleHtml,
  isolatedTestRoot,
  runeIndexOf,
} from "./test-fixtures";
import type { ContentItem, ReadingCommandInput } from "./types";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const HOUR_MS = 3_600_000;

function htmlResponse(html: string, finalUrl: string): Fetched {
  return {
    bytes: new TextEncoder().encode(html),
    finalUrl,
    mediaType: "text/html",
  };
}

async function currentGeneration(root: string): Promise<number> {
  const pointer = JSON.parse(await readFile(`${root}/current.json`, "utf8")) as {
    generation: number;
  };
  return pointer.generation;
}

async function storedState(root: string) {
  const store = new GenerationStore(root);
  await store.open();
  return store.state;
}

function makeService(nowRef: { now: number }): ReaderService {
  return new ReaderService({
    fetcher: async (url) =>
      htmlResponse(articleHtml(`${ARTICLE_P2} Unique capture body for ${url}.`), url),
    nowMs: () => nowRef.now,
  });
}

async function capture(service: ReaderService, slug: string): Promise<string> {
  const outcome = await service.captureUrl(`https://example.com/${slug}`);
  expect(outcome.duplicate).toBe(false);
  return outcome.item.id;
}

test("every reading transition updates the item and appends exactly one event", async () => {
  const root = isolatedTestRoot("transitions");
  const nowRef = { now: 1_700_000_000_000 };
  const service = makeService(nowRef);
  await service.open(root);
  const itemId = await capture(service, "transitions");

  const eventsFor = async () =>
    (await storedState(root)).readingEvents.filter(
      (event) => event.contentId === itemId,
    );

  nowRef.now += 1000;
  const progressed = await service.readingCommand({
    itemId,
    action: "progress",
    progressBps: 2500,
  });
  expect(progressed.item.progressBps).toBe(2500);
  expect(progressed.item.readingState).toBe("unread");
  expect(progressed.item.lastOpenedAtMs).toBeNull();
  expect(progressed.item.triagedAtMs).toBeNull();
  expect((await eventsFor()).length).toBe(1);
  expect((await eventsFor())[0]).toMatchObject({
    kind: "progress",
    state: "unread",
    progressBps: 2500,
  });

  const generationBeforeInvalid = await currentGeneration(root);
  await expect(
    service.readingCommand({ itemId, action: "progress" }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.readingCommand({ itemId, action: "progress", progressBps: -1 }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.readingCommand({ itemId, action: "progress", progressBps: 10001 }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.readingCommand({ itemId, action: "progress", progressBps: 12.5 }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await currentGeneration(root)).toBe(generationBeforeInvalid);
  expect((await eventsFor()).length).toBe(1);
  expect((await service.readerSnapshot(itemId)).item.progressBps).toBe(2500);

  nowRef.now += 1000;
  await service.readingCommand({ itemId, action: "progress", progressBps: 0 });
  const progressedTop = await service.readingCommand({
    itemId,
    action: "progress",
    progressBps: 10000,
  });
  expect(progressedTop.item.progressBps).toBe(10000);
  expect((await eventsFor()).length).toBe(3);

  nowRef.now += 1000;
  const openedAt = nowRef.now;
  const opened = await service.readingCommand({ itemId, action: "open" });
  expect(opened.item.readingState).toBe("reading");
  expect(opened.item.lastOpenedAtMs).toBe(openedAt);
  expect(opened.item.triagedAtMs).toBe(openedAt);
  expect((await eventsFor()).length).toBe(4);

  nowRef.now += 1000;
  const planned = await service.readingCommand({
    itemId,
    action: "plan",
    plannedForMs: nowRef.now + DAY_MS,
  });
  expect(planned.item.plannedForMs).toBe(nowRef.now + DAY_MS);
  const generationBeforeBadPlan = await currentGeneration(root);
  await expect(
    service.readingCommand({ itemId, action: "plan", plannedForMs: 1.5 }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await currentGeneration(root)).toBe(generationBeforeBadPlan);
  const unplanned = await service.readingCommand({
    itemId,
    action: "plan",
    plannedForMs: null,
  });
  expect(unplanned.item.plannedForMs).toBeNull();
  expect((await eventsFor()).length).toBe(6);

  nowRef.now += 1000;
  const shortlistedAt = nowRef.now;
  const shortlisted = await service.readingCommand({ itemId, action: "shortlist" });
  expect(shortlisted.item.shortlistedAtMs).toBe(shortlistedAt);
  nowRef.now += 1000;
  const reshortlisted = await service.readingCommand({
    itemId,
    action: "shortlist",
    shortlisted: true,
  });
  expect(reshortlisted.item.shortlistedAtMs).toBe(shortlistedAt);
  const unshortlisted = await service.readingCommand({
    itemId,
    action: "shortlist",
    shortlisted: false,
  });
  expect(unshortlisted.item.shortlistedAtMs).toBeNull();
  expect((await eventsFor()).length).toBe(9);
  expect((await eventsFor())[8]).toMatchObject({ kind: "shortlist", shortlisted: false });

  nowRef.now += 1000;
  const archivedAt = nowRef.now;
  const archived = await service.readingCommand({ itemId, action: "archive" });
  expect(archived.item.archivedAtMs).toBe(archivedAt);
  nowRef.now += 1000;
  const rearchived = await service.readingCommand({
    itemId,
    action: "archive",
    archived: true,
  });
  expect(rearchived.item.archivedAtMs).toBe(archivedAt);
  const unarchived = await service.readingCommand({
    itemId,
    action: "archive",
    archived: false,
  });
  expect(unarchived.item.archivedAtMs).toBeNull();
  expect((await eventsFor()).length).toBe(12);

  nowRef.now += 1000;
  const finishedAt = nowRef.now;
  const finished = await service.readingCommand({ itemId, action: "finish" });
  expect(finished.item.readingState).toBe("finished");
  expect(finished.item.completionKind).toBe("read");
  expect(finished.item.completedAtMs).toBe(finishedAt);
  expect(finished.item.progressBps).toBe(10000);
  expect((await eventsFor()).length).toBe(13);
  expect((await eventsFor())[12]).toMatchObject({
    kind: "finish",
    state: "finished",
    completionKind: "read",
    progressBps: 10000,
  });
  const generationBeforeRefinish = await currentGeneration(root);
  await expect(
    service.readingCommand({ itemId, action: "finish", completionKind: "skimmed" }),
  ).rejects.toMatchObject({ code: "conflict" });
  expect(await currentGeneration(root)).toBe(generationBeforeRefinish);
  expect((await eventsFor()).length).toBe(13);

  await expect(
    service.readingCommand({
      itemId,
      action: "finish",
      completionKind: "audio",
    } as unknown as ReadingCommandInput),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.readingCommand({
      itemId,
      action: "delete",
    } as unknown as ReadingCommandInput),
  ).rejects.toMatchObject({ code: "invalid" });
  for (const action of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    await expect(
      service.readingCommand({ itemId, action } as unknown as ReadingCommandInput),
    ).rejects.toMatchObject({ code: "invalid" });
  }
  expect((await eventsFor()).length).toBe(13);

  nowRef.now += 1000;
  const reopened = await service.readingCommand({ itemId, action: "reopen" });
  expect(reopened.item.readingState).toBe("reading");
  expect(reopened.item.completionKind).toBe("");
  expect(reopened.item.completedAtMs).toBeNull();
  expect(reopened.item.progressBps).toBe(10000);
  expect((await eventsFor()).length).toBe(14);
  await expect(
    service.readingCommand({ itemId, action: "reopen" }),
  ).rejects.toMatchObject({ code: "conflict" });
  expect((await eventsFor()).length).toBe(14);

  nowRef.now += 1000;
  const skimmed = await service.readingCommand({
    itemId,
    action: "finish",
    completionKind: "skimmed",
  });
  expect(skimmed.item.completionKind).toBe("skimmed");
  expect((await eventsFor()).length).toBe(15);

  nowRef.now += 1000;
  const otherId = await capture(service, "triage-only");
  nowRef.now += 1000;
  const triageAt = nowRef.now;
  const triaged = await service.readingCommand({ itemId: otherId, action: "triage" });
  expect(triaged.item.triagedAtMs).toBe(triageAt);
  expect(triaged.item.readingState).toBe("unread");
  expect(triaged.item.lastOpenedAtMs).toBeNull();
  nowRef.now += 1000;
  const retriaged = await service.readingCommand({ itemId: otherId, action: "triage" });
  expect(retriaged.item.triagedAtMs).toBe(triageAt);
  const otherEvents = (await storedState(root)).readingEvents.filter(
    (event) => event.contentId === otherId,
  );
  expect(otherEvents.length).toBe(2);
  expect(otherEvents.map((event) => event.kind)).toEqual(["triage", "triage"]);

  const thirdId = await capture(service, "reopen-unread");
  await expect(
    service.readingCommand({ itemId: thirdId, action: "reopen" }),
  ).rejects.toMatchObject({ code: "conflict" });
  expect(
    (await storedState(root)).readingEvents.filter(
      (event) => event.contentId === thirdId,
    ).length,
  ).toBe(0);
});

test("today surfaces suggested agent recommendations and skips dismissed ones", async () => {
  const root = isolatedTestRoot("today-recommendations");
  const base = Date.UTC(2024, 0, 16, 9, 0, 0);
  const nowRef = { now: base };
  const service = makeService(nowRef);
  await service.open(root);
  const main = await capture(service, "recommendation-main");
  nowRef.now = base + HOUR_MS;
  const other = await capture(service, "recommendation-other");
  nowRef.now = base + 2 * HOUR_MS;
  const dismissed = await capture(service, "recommendation-dismissed");

  const task = (
    await service.submitTask({
      kind: "discover_relations",
      agentId: "pi",
      provider: "magpie",
      modelId: "test-model",
      language: "en",
      idempotencyKey: "recommendation-test",
      contentId: main,
    })
  ).task;

  const store = new GenerationStore(root);
  await store.open();
  await store.transact((draft) => {
    draft.readingRecommendations = [
      {
        id: "rc_suggested0000000000000001",
        contentId: other,
        taskId: task.id,
        reason: "Read this next",
        status: "suggested",
        createdAtMs: base + 3 * HOUR_MS,
        dismissedAtMs: null,
      },
      {
        id: "rc_dismissed0000000000000002",
        contentId: dismissed,
        taskId: task.id,
        reason: "Already dismissed",
        status: "dismissed",
        createdAtMs: base + 4 * HOUR_MS,
        dismissedAtMs: base + 5 * HOUR_MS,
      },
    ];
  });

  const reopened = makeService(nowRef);
  await reopened.open(root);
  const today = await reopened.todaySnapshot();
  expect(today.recommendations.map((entry) => entry.item.id)).toEqual([other]);
  expect(today.recommendations[0].reason).toBe("Read this next");
  expect(today.recommendations[0].source).toBe("agent");
  expect(today.recommendations[0].recommendationId).toBe("rc_suggested0000000000000001");
  expect(today.entries.map((entry) => entry.item.id)).not.toContain(other);
});

test("today orders overrides first, skips hidden slots on move, and restores position", async () => {
  const root = isolatedTestRoot("today");
  const base = Date.UTC(2024, 0, 15, 9, 0, 0);
  const nowRef = { now: base };
  const service = makeService(nowRef);
  await service.open(root);
  const ids = [base, base + HOUR_MS, base + 2 * HOUR_MS];
  const items: string[] = [];
  for (const [index, at] of ids.entries()) {
    nowRef.now = at;
    items.push(await capture(service, `today-${index}`));
  }
  const [first, second, third] = items;

  nowRef.now = base + 3 * HOUR_MS;
  await service.readingCommand({ itemId: first, action: "open" });
  nowRef.now = base + 4 * HOUR_MS;
  await service.readingCommand({ itemId: second, action: "open" });
  nowRef.now = base + 5 * HOUR_MS;
  await service.readingCommand({ itemId: third, action: "shortlist" });
  nowRef.now = base + 5 * HOUR_MS + 1000;
  await service.readingCommand({ itemId: second, action: "shortlist" });

  const initial = await service.todaySnapshot();
  expect(initial.entries.map((entry) => entry.item.id)).toEqual([second, first, third]);
  expect(initial.entries.map((entry) => entry.source)).toEqual([
    "continue",
    "continue",
    "shortlist",
  ]);
  expect(initial.hidden).toEqual([]);
  expect(initial.recommendations).toEqual([]);
  expect(initial.staleDays).toBe(30);
  expect(initial.totalMinutes).toBeGreaterThanOrEqual(3);
  expect(initial.entries[0].recommendationId).toBeNull();
  expect(initial.entries[0].reason).toBe("");

  await expect(
    service.moveTodayItem(first, 0 as unknown as -1 | 1),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(service.moveTodayItem(first, 2 as unknown as -1 | 1)).rejects.toMatchObject({
    code: "invalid",
  });

  const generationBeforeNoop = await currentGeneration(root);
  const noop = await service.moveTodayItem(third, 1);
  expect(noop.entries.map((entry) => entry.item.id)).toEqual([second, first, third]);
  expect(await currentGeneration(root)).toBe(generationBeforeNoop);

  nowRef.now = base + 6 * HOUR_MS;
  const movedFirst = await service.moveTodayItem(first, -1);
  expect(movedFirst.entries.map((entry) => entry.item.id)).toEqual([first, second, third]);

  nowRef.now = base + 7 * HOUR_MS;
  const hiddenSecond = await service.hideTodayItem(second);
  expect(hiddenSecond.entries.map((entry) => entry.item.id)).toEqual([first, third]);
  expect(hiddenSecond.hidden.map((entry) => entry.item.id)).toEqual([second]);
  expect(hiddenSecond.totalMinutes).toBeLessThan(initial.totalMinutes);

  nowRef.now = base + 8 * HOUR_MS;
  const skipped = await service.moveTodayItem(first, 1);
  expect(skipped.entries.map((entry) => entry.item.id)).toEqual([third, first]);
  expect(skipped.hidden.map((entry) => entry.item.id)).toEqual([second]);

  nowRef.now = base + 9 * HOUR_MS;
  const restored = await service.unhideTodayItem(second);
  expect(restored.entries.map((entry) => entry.item.id)).toEqual([third, second, first]);
  expect(restored.hidden).toEqual([]);

  nowRef.now = base + 9 * HOUR_MS + 1000;
  const outsider = await capture(service, "today-outsider");
  await expect(service.hideTodayItem(outsider)).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(service.unhideTodayItem(outsider)).rejects.toMatchObject({
    code: "not_found",
  });
  const outsiderMove = await service.moveTodayItem(outsider, -1);
  expect(outsiderMove.entries.map((entry) => entry.item.id)).toEqual([
    third,
    second,
    first,
  ]);

  nowRef.now = base + 20 * HOUR_MS;
  await service.readingCommand({ itemId: outsider, action: "open" });
  const withOutsider = await service.todaySnapshot();
  expect(withOutsider.entries.map((entry) => entry.item.id)).toEqual([
    third,
    second,
    first,
    outsider,
  ]);
  expect(withOutsider.entries[3].source).toBe("continue");

  nowRef.now = base + 21 * HOUR_MS;
  await service.readingCommand({ itemId: second, action: "finish" });
  const afterFinish = await service.todaySnapshot();
  expect(afterFinish.entries.map((entry) => entry.item.id)).toEqual([
    third,
    second,
    first,
    outsider,
  ]);
  expect(afterFinish.entries[1].source).toBe("shortlist");
  expect(afterFinish.hidden).toEqual([]);
});

test("timeline acquisition is Monday-start and zero-filled, completion pages by cursor", async () => {
  const root = isolatedTestRoot("timeline");
  const monday15 = Date.UTC(2024, 0, 15, 10, 0, 0);
  const nowRef = { now: monday15 };
  const service = makeService(nowRef);
  await service.open(root);

  nowRef.now = Date.UTC(2024, 0, 8, 9, 0, 0);
  const previous = await capture(service, "timeline-previous");
  nowRef.now = Date.UTC(2024, 0, 15, 9, 0, 0);
  const current = await capture(service, "timeline-current");
  nowRef.now = Date.UTC(2024, 0, 16, 9, 0, 0);
  const archived = await capture(service, "timeline-archived");

  nowRef.now = Date.UTC(2024, 0, 16, 10, 0, 0);
  await service.readingCommand({
    itemId: current,
    action: "finish",
    completionKind: "skimmed",
  });
  nowRef.now = Date.UTC(2024, 0, 16, 11, 0, 0);
  await service.readingCommand({ itemId: archived, action: "archive" });

  nowRef.now = monday15 + DAY_MS;
  const acquisition = await service.timelineSnapshot("acquisition", 2);
  expect(acquisition.mode).toBe("acquisition");
  expect(acquisition.fromMs).toBe(Date.UTC(2024, 0, 8));
  expect(acquisition.toMs).toBe(Date.UTC(2024, 0, 22));
  expect(acquisition.weeks.length).toBe(2);
  expect(acquisition.weeks[0].startMs).toBe(Date.UTC(2024, 0, 8));
  expect(acquisition.weeks[0].saved).toBe(1);
  expect(acquisition.weeks[0].remaining).toBe(1);
  expect(acquisition.weeks[0].days.map((day) => day.dayMs)).toEqual([
    Date.UTC(2024, 0, 8),
  ]);
  expect(acquisition.weeks[0].days[0].entries.map((entry) => entry.id)).toEqual([
    previous,
  ]);
  expect(acquisition.weeks[1].startMs).toBe(Date.UTC(2024, 0, 15));
  expect(acquisition.weeks[1].saved).toBe(2);
  expect(acquisition.weeks[1].remaining).toBe(0);
  expect(acquisition.weeks[1].days.map((day) => day.dayMs)).toEqual([
    Date.UTC(2024, 0, 15),
    Date.UTC(2024, 0, 16),
  ]);
  expect(acquisition.history).toEqual([]);
  expect(acquisition.nextCursor).toBeNull();

  const fourWeeks = await service.timelineSnapshot("acquisition", 4);
  expect(fourWeeks.weeks.length).toBe(4);
  expect(fourWeeks.weeks[0]).toEqual({
    startMs: Date.UTC(2023, 11, 25),
    saved: 0,
    remaining: 0,
    days: [],
  });
  expect(fourWeeks.weeks[1].saved).toBe(0);
  const defaulted = await service.timelineSnapshot("acquisition", 0);
  expect(defaulted.weeks.length).toBe(8);
  const omitted = await service.timelineSnapshot("acquisition");
  expect(omitted.weeks.length).toBe(8);

  await expect(
    service.timelineSnapshot("bogus" as unknown as "acquisition", 2),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(service.timelineSnapshot("acquisition", 27)).rejects.toMatchObject({
    code: "invalid",
  });
  await expect(service.timelineSnapshot("acquisition", -1)).rejects.toMatchObject({
    code: "invalid",
  });
  await expect(service.timelineSnapshot("acquisition", 2.5)).rejects.toMatchObject({
    code: "invalid",
  });

  nowRef.now = Date.UTC(2024, 0, 16, 12, 0, 0);
  await service.readingCommand({
    itemId: previous,
    action: "finish",
    completionKind: "read",
  });
  nowRef.now = Date.UTC(2024, 0, 16, 13, 0, 0);
  await service.readingCommand({ itemId: previous, action: "reopen" });
  nowRef.now = Date.UTC(2024, 0, 16, 14, 0, 0);
  await service.readingCommand({
    itemId: previous,
    action: "finish",
    completionKind: "skimmed",
  });

  const completion = await service.timelineSnapshot("completion", 2);
  expect(completion.weeks[0].saved).toBe(0);
  expect(completion.weeks[0].days).toEqual([]);
  expect(completion.history.map((entry) => entry.item.id)).toEqual([
    previous,
    previous,
    current,
  ]);
  expect(completion.history.map((entry) => entry.completion)).toEqual([
    "skimmed",
    "read",
    "skimmed",
  ]);
  expect(completion.history[0].atMs).toBe(Date.UTC(2024, 0, 16, 14, 0, 0));
  expect(completion.nextCursor).toBeNull();
});

function seededItem(id: string, acquiredAtMs: number): ContentItem {
  return {
    id,
    title: `Seeded ${id}`,
    author: "",
    source: "",
    canonicalUrl: `https://example.com/${id}`,
    contentType: "blog",
    currentVersionId: "",
    readingState: "finished",
    completionKind: "read",
    progressBps: 10000,
    acquiredAtMs,
    updatedAtMs: acquiredAtMs,
    lastOpenedAtMs: null,
    completedAtMs: acquiredAtMs,
    archivedAtMs: null,
    shortlistedAtMs: null,
    triagedAtMs: acquiredAtMs,
    plannedForMs: null,
  };
}

test("timeline completion cursor pages 100 rows and breaks same-time ties by event id", async () => {
  const root = isolatedTestRoot("timeline-paging");
  const weekStart = Date.UTC(2024, 0, 15);
  const seeded = new GenerationStore(root);
  await seeded.open();
  const newest = Date.UTC(2024, 0, 21, 12, 0, 0);
  await seeded.transact((draft) => {
    for (let index = 0; index < 105; index++) {
      const atMs = newest - index * 1000;
      const itemId = `ci_seeded${String(index).padStart(18, "0")}`;
      draft.items.push(seededItem(itemId, atMs));
      draft.readingEvents.push({
        id: `ev_seeded${String(index).padStart(18, "0")}`,
        contentId: itemId,
        kind: "finish",
        atMs,
        state: "finished",
        completionKind: "read",
        progressBps: 10000,
        archived: false,
        shortlisted: false,
      });
    }
  });
  expect(weekStart).toBe(Date.UTC(2024, 0, 15));

  const nowRef = { now: Date.UTC(2024, 0, 17, 12, 0, 0) };
  const service = makeService(nowRef);
  await service.open(root);
  const pageOne = await service.timelineSnapshot("completion", 1);
  expect(pageOne.history.length).toBe(100);
  expect(pageOne.history[0].atMs).toBe(newest);
  expect(pageOne.history[99].atMs).toBe(newest - 99 * 1000);
  const expectedCursor = `${newest - 99 * 1000}:ev_seeded${String(99).padStart(18, "0")}`;
  expect(pageOne.nextCursor).toBe(expectedCursor);

  const pageTwo = await service.timelineSnapshot("completion", 1, pageOne.nextCursor ?? undefined);
  expect(pageTwo.history.length).toBe(5);
  expect(pageTwo.history[0].atMs).toBe(newest - 100 * 1000);
  expect(pageTwo.history[4].atMs).toBe(newest - 104 * 1000);
  expect(pageTwo.nextCursor).toBeNull();

  await expect(
    service.timelineSnapshot("completion", 1, "no-separator"),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.timelineSnapshot("completion", 1, "soon:ev_seeded000000000000000000"),
  ).rejects.toMatchObject({ code: "invalid" });

  const tieRoot = isolatedTestRoot("timeline-ties");
  const tieStore = new GenerationStore(tieRoot);
  await tieStore.open();
  const tieAt = Date.UTC(2024, 0, 16, 12, 0, 0);
  await tieStore.transact((draft) => {
    for (const suffix of ["a", "b", "c"]) {
      const itemId = `ci_tie${suffix}${"0".repeat(18)}`;
      draft.items.push(seededItem(itemId, tieAt));
      draft.readingEvents.push({
        id: `ev_tie${suffix}${"0".repeat(18)}`,
        contentId: itemId,
        kind: "finish",
        atMs: tieAt,
        state: "finished",
        completionKind: "skimmed",
        progressBps: 10000,
        archived: false,
        shortlisted: false,
      });
    }
  });
  const tieService = makeService(nowRef);
  await tieService.open(tieRoot);
  const ties = await tieService.timelineSnapshot("completion", 1);
  expect(ties.history.map((entry) => entry.item.id)).toEqual([
    `ci_tiec${"0".repeat(18)}`,
    `ci_tieb${"0".repeat(18)}`,
    `ci_tiea${"0".repeat(18)}`,
  ]);
});

test("insights returns twelve weekly flow rows and five unread-age buckets", async () => {
  const root = isolatedTestRoot("insights");
  const now = Date.UTC(2024, 0, 17, 12, 0, 0);
  const nowRef = { now };
  const service = makeService(nowRef);
  await service.open(root);

  const captureAt = async (at: number, slug: string): Promise<string> => {
    nowRef.now = at;
    return capture(service, slug);
  };
  const commandAt = async (
    at: number,
    input: ReadingCommandInput,
  ): Promise<void> => {
    nowRef.now = at;
    await service.readingCommand(input);
  };

  const fresh = await captureAt(now - HOUR_MS, "insights-fresh");
  await commandAt(nowRef.now, { itemId: fresh, action: "finish", completionKind: "read" });
  await commandAt(nowRef.now, { itemId: fresh, action: "reopen" });

  const boundary = await captureAt(now - DAY_MS, "insights-boundary");
  expect(boundary.startsWith("ci_")).toBe(true);

  const threeDays = await captureAt(now - 3 * DAY_MS, "insights-three-days");
  await commandAt(now - 2 * DAY_MS, {
    itemId: threeDays,
    action: "finish",
    completionKind: "skimmed",
  });
  await commandAt(now - 2 * DAY_MS, { itemId: threeDays, action: "reopen" });

  const archivedItem = await captureAt(now - 2 * DAY_MS, "insights-archived");
  await commandAt(now - 2 * DAY_MS, { itemId: archivedItem, action: "archive" });

  const twentyDays = await captureAt(now - 20 * DAY_MS, "insights-twenty-days");
  await commandAt(now - 20 * DAY_MS + HOUR_MS, {
    itemId: twentyDays,
    action: "finish",
    completionKind: "skimmed",
  });
  await commandAt(now - 20 * DAY_MS + HOUR_MS, {
    itemId: twentyDays,
    action: "reopen",
  });

  await captureAt(now - 40 * DAY_MS, "insights-forty-days");

  await captureAt(now - 100 * DAY_MS, "insights-hundred-days");

  const oldFinished = await captureAt(now - 100 * DAY_MS, "insights-old-finished");
  await commandAt(now - 100 * DAY_MS + HOUR_MS, {
    itemId: oldFinished,
    action: "finish",
    completionKind: "read",
  });

  nowRef.now = now;
  const insights = await service.insightsSnapshot();
  expect(insights.nowMs).toBe(now);
  expect(insights.weeks.length).toBe(12);
  expect(insights.weeks[0].startMs).toBe(Date.UTC(2023, 9, 30));
  expect(insights.weeks[11].startMs).toBe(Date.UTC(2024, 0, 15));
  const savedTotal = insights.weeks.reduce((sum, week) => sum + week.saved, 0);
  expect(savedTotal).toBe(6);
  expect(insights.weeks[11]).toEqual({
    startMs: Date.UTC(2024, 0, 15),
    saved: 3,
    read: 1,
    skimmed: 1,
  });
  expect(insights.weeks[10].saved).toBe(1);
  expect(insights.weeks[10].skimmed).toBe(0);
  expect(insights.weeks[8]).toEqual({
    startMs: Date.UTC(2023, 11, 25),
    saved: 1,
    read: 0,
    skimmed: 1,
  });
  expect(insights.weeks[5].saved).toBe(1);
  expect(insights.ages).toEqual([1, 2, 1, 1, 1]);
});

test("notes create, edit with revision conflicts, and link by exact passage coordinates", async () => {
  const root = isolatedTestRoot("notes");
  const nowRef = { now: 1_700_000_000_000 };
  const service = makeService(nowRef);
  await service.open(root);
  const itemId = await capture(service, "notes");
  const otherId = await capture(service, "notes-other");

  const snapshot = await service.readerSnapshot(itemId);
  const block = snapshot.blocks[0];
  const markerStart = block.startRune + runeIndexOf(block.text, "citation target");
  const selection = {
    itemId,
    versionId: snapshot.versionId,
    blockId: block.id,
    startRune: markerStart,
    endRune: markerStart + "citation target".length,
  };
  const savedPassage = await service.saveSelection(selection);

  await expect(
    service.saveNote({
      contentId: itemId,
      title: "  ",
      markdown: "\n",
      expectedRevision: null,
    }),
  ).rejects.toMatchObject({ code: "invalid" });

  const unknownItem = "ci_unknown000000000000001";
  await expect(
    service.saveNote({
      contentId: unknownItem,
      title: "Missing",
      markdown: "Body",
      expectedRevision: null,
    }),
  ).rejects.toMatchObject({ code: "not_found" });

  await expect(
    service.saveNote({
      contentId: itemId,
      title: "Premature revision",
      markdown: "Body",
      expectedRevision: 1,
    }),
  ).rejects.toMatchObject({ code: "invalid" });

  nowRef.now += 1000;
  const note = await service.saveNote({
    noteId: null,
    contentId: itemId,
    title: "First title",
    markdown: "First body",
    expectedRevision: null,
  });
  expect(note.revision).toBe(1);
  expect(note.resourceId.startsWith("rs_")).toBe(true);
  expect(note.id.startsWith("nt_")).toBe(true);
  expect(note.contentId).toBe(itemId);
  let stored = await storedState(root);
  expect(stored.noteRevisions.length).toBe(1);
  expect(stored.noteRevisions[0]).toMatchObject({
    noteId: note.id,
    revision: 1,
    parentRevision: 0,
    origin: "human",
  });

  const linked = await service.linkNoteToPassage({ noteId: note.id, ...selection });
  expect(linked.links.length).toBe(1);
  expect(linked.links[0]).toMatchObject({
    noteId: note.id,
    resourceId: savedPassage.resourceId,
    kind: "passage",
    contentId: itemId,
    versionId: snapshot.versionId,
    blockId: block.id,
    quote: "citation target",
    startRune: selection.startRune,
    endRune: selection.endRune,
    page: null,
  });
  expect(linked.notes.map((entry) => entry.id)).toEqual([note.id]);

  const generationBeforeRelink = await currentGeneration(root);
  const relinked = await service.linkNoteToPassage({ noteId: note.id, ...selection });
  expect(relinked.links.length).toBe(1);
  expect(await currentGeneration(root)).toBe(generationBeforeRelink);

  await expect(
    service.linkNoteToPassage({
      noteId: note.id,
      ...selection,
      startRune: selection.startRune + 1,
      endRune: selection.endRune + 1,
    }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    service.linkNoteToPassage({
      noteId: "nt_unknown000000000000001",
      ...selection,
    }),
  ).rejects.toMatchObject({ code: "not_found" });
  expect((await service.notesSnapshot(itemId)).links.length).toBe(1);

  await expect(
    service.saveNote({
      noteId: note.id,
      contentId: itemId,
      title: "Edited",
      markdown: "Second body",
      expectedRevision: null,
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  const generationBeforeConflict = await currentGeneration(root);
  await expect(
    service.saveNote({
      noteId: note.id,
      contentId: otherId,
      title: "Moved",
      markdown: "Second body",
      expectedRevision: 1,
    }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.saveNote({
      noteId: note.id,
      contentId: itemId,
      title: "Stale",
      markdown: "Second body",
      expectedRevision: 7,
    }),
  ).rejects.toMatchObject({ code: "conflict" });
  expect(await currentGeneration(root)).toBe(generationBeforeConflict);

  nowRef.now += 1000;
  const edited = await service.saveNote({
    noteId: note.id,
    contentId: itemId,
    title: "Edited title",
    markdown: "Second body",
    expectedRevision: 1,
  });
  expect(edited.revision).toBe(2);
  expect(edited.createdAtMs).toBe(note.createdAtMs);
  expect(edited.updatedAtMs).toBe(nowRef.now);

  await expect(
    service.saveNote({
      noteId: note.id,
      contentId: itemId,
      title: "Stale again",
      markdown: "Third body",
      expectedRevision: 1,
    }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    service.saveNote({
      noteId: "nt_unknown000000000000001",
      contentId: itemId,
      title: "Ghost",
      markdown: "Body",
      expectedRevision: 1,
    }),
  ).rejects.toMatchObject({ code: "not_found" });

  stored = await storedState(root);
  const revisions = stored.noteRevisions.filter((row) => row.noteId === note.id);
  expect(revisions.length).toBe(2);
  expect(revisions[1]).toMatchObject({
    revision: 2,
    parentRevision: 1,
    title: "Edited title",
    markdown: "Second body",
  });

  const reopened = makeService(nowRef);
  await reopened.open(root);
  const persisted = await reopened.notesSnapshot(itemId);
  expect(persisted.notes.length).toBe(1);
  expect(persisted.notes[0].title).toBe("Edited title");
  expect(persisted.notes[0].revision).toBe(2);
  expect(persisted.links.length).toBe(1);
  expect(persisted.hasMoreNotes).toBe(false);
  expect(persisted.hasMoreLinks).toBe(false);

  const itemStore = new GenerationStore(root);
  await itemStore.open();
  await itemStore.transact((draft) => {
    const other = draft.items.find((item) => item.id === otherId);
    if (other) other.title = "Other article";
  });
  const acrossItems = makeService(nowRef);
  await acrossItems.open(root);
  nowRef.now += 1000;
  await acrossItems.saveNote({
    contentId: otherId,
    title: "Other item note",
    markdown: "Across items",
    expectedRevision: null,
  });
  const generationBeforeOverview = await currentGeneration(root);
  const overview = await acrossItems.notesOverview();
  expect(overview.hasMore).toBe(false);
  expect(overview.notes.length).toBe(2);
  expect(overview.notes[0]).toMatchObject({
    title: "Other item note",
    contentTitle: "Other article",
    sourceUrl: "https://example.com/notes-other",
  });
  expect(overview.notes[1]).toMatchObject({
    title: "Edited title",
    contentTitle: "Fixture Article",
    sourceUrl: "https://example.com/notes",
  });
  expect(await currentGeneration(root)).toBe(generationBeforeOverview);

  const empty = await reopened.notesSnapshot(unknownItem);
  expect(empty).toEqual({
    notes: [],
    links: [],
    hasMoreNotes: false,
    hasMoreLinks: false,
  });
});

test("notes snapshot bounds notes at 50 and links at 200 with hasMore flags", async () => {
  const root = isolatedTestRoot("notes-bounds");
  const nowRef = { now: 1_700_000_000_000 };
  const service = makeService(nowRef);
  await service.open(root);
  const itemId = await capture(service, "notes-bounds");

  for (let index = 0; index < 51; index++) {
    await service.saveNote({
      contentId: itemId,
      title: `Note ${index}`,
      markdown: "Body",
      expectedRevision: null,
    });
  }
  const bounded = await service.notesSnapshot(itemId);
  expect(bounded.notes.length).toBe(50);
  expect(bounded.hasMoreNotes).toBe(true);
  expect(bounded.hasMoreLinks).toBe(false);
  const overview = await service.notesOverview();
  expect(overview.notes.length).toBe(50);
  expect(overview.hasMore).toBe(true);
  expect(overview.notes[0]).toMatchObject({
    contentTitle: "Fixture Article",
    sourceUrl: "https://example.com/notes-bounds",
  });

  const noteId = bounded.notes[0].id;
  const store = new GenerationStore(root);
  await store.open();
  await store.transact((draft) => {
    for (let index = 0; index < 201; index++) {
      draft.noteLinks.push({
        noteId,
        resourceId: `rs_linkseed${String(index).padStart(16, "0")}`,
        kind: "content_item",
        contentId: "",
        versionId: "",
        blockId: "",
        quote: "",
        startRune: 0,
        endRune: 0,
        page: null,
        createdAtMs: 1_700_000_000_000,
      });
    }
  });
  const reopened = makeService(nowRef);
  await reopened.open(root);
  const withLinks = await reopened.notesSnapshot(itemId);
  expect(withLinks.links.length).toBe(200);
  expect(withLinks.hasMoreLinks).toBe(true);
  const firstLink = withLinks.links[0];
  expect(firstLink.resourceId).toBe(
    `rs_linkseed${String(0).padStart(16, "0")}`,
  );
  expect(firstLink.kind).toBe("content");
  expect(firstLink.contentId).toBe(firstLink.resourceId);
});
