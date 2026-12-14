import { expect, test } from "nsh/test";
import {
  capturePdf,
  hideTodayItem,
  insightsSnapshot,
  linkNoteToPassage,
  listItems,
  moveTodayItem,
  notesOverview,
  notesSnapshot,
  open,
  readerSnapshot,
  readingCommand,
  saveNote,
  saveSelection,
  timelineSnapshot,
  todaySnapshot,
  unhideTodayItem,
} from "../api/reader-core";
import { isolatedTestRoot, makeSyntheticPdf, runeIndexOf } from "./test-fixtures";

test("api reading, today, timeline, insights, and notes delegate to the core", async () => {
  const root = isolatedTestRoot("api-reading-notes");
  await open(root);

  const captured = await capturePdf(makeSyntheticPdf(), "api-notes.pdf");
  const itemId = captured.item.id;
  const snapshot = await readerSnapshot(itemId);
  const block = snapshot.blocks[0];
  const start = block.startRune + runeIndexOf(block.text, "page one marker");
  const selection = {
    itemId,
    versionId: snapshot.versionId,
    blockId: block.id,
    startRune: start,
    endRune: start + "page one marker".length,
  };
  const savedSelection = await saveSelection(selection);
  expect(savedSelection.anchor.quote).toBe("page one marker");

  const note = await saveNote({
    noteId: null,
    contentId: itemId,
    title: "API note",
    markdown: "Linked body",
    expectedRevision: null,
  });
  expect(note.revision).toBe(1);
  const linked = await linkNoteToPassage({ noteId: note.id, ...selection });
  expect(linked.links.length).toBe(1);
  expect(linked.links[0].quote).toBe("page one marker");
  expect((await notesSnapshot(itemId)).notes[0].title).toBe("API note");
  const overview = await notesOverview();
  expect(overview).toMatchObject({ hasMore: false });
  expect(overview.notes[0]).toMatchObject({
    title: "API note",
    contentTitle: "api-notes.pdf",
    sourceUrl: "",
  });

  const opened = await readingCommand({ itemId, action: "open" });
  expect(opened.item.readingState).toBe("reading");

  const today = await todaySnapshot();
  expect(today.entries.map((entry) => entry.item.id)).toEqual([itemId]);
  expect(today.recommendations).toEqual([]);

  const moved = await moveTodayItem(itemId, -1);
  expect(moved.entries.map((entry) => entry.item.id)).toEqual([itemId]);

  const hidden = await hideTodayItem(itemId);
  expect(hidden.entries).toEqual([]);
  expect(hidden.hidden.map((entry) => entry.item.id)).toEqual([itemId]);

  const restored = await unhideTodayItem(itemId);
  expect(restored.entries.map((entry) => entry.item.id)).toEqual([itemId]);

  const acquisition = await timelineSnapshot("acquisition", 2);
  expect(acquisition.weeks.length).toBe(2);
  expect(acquisition.weeks[1].saved).toBe(1);

  const finished = await readingCommand({
    itemId,
    action: "finish",
    completionKind: "read",
  });
  expect(finished.item.readingState).toBe("finished");

  const completion = await timelineSnapshot("completion", 2);
  expect(completion.history.length).toBe(1);
  expect(completion.history[0].completion).toBe("read");
  expect(completion.nextCursor).toBeNull();

  const insights = await insightsSnapshot();
  expect(insights.weeks.length).toBe(12);
  expect(insights.weeks[11].saved).toBe(1);
  expect(insights.weeks[11].read).toBe(1);
  expect(insights.ages).toEqual([0, 0, 0, 0, 0]);

  await readingCommand({ itemId, action: "triage" });
  expect((await listItems({ triaged: true })).map((item) => item.id)).toEqual([itemId]);
  expect(await listItems({ triaged: false })).toEqual([]);
});
