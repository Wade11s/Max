import { expect, open, test } from "nsh/test";
import {
  openMacStore,
  PROPOSAL_REASON,
  PROPOSAL_TAG_NAME,
  seedMacStore,
} from "./seed-store";

type OpenedApp = Awaited<ReturnType<typeof open>>;

const LOG_DIR = "../.scratch/nsh-migration/logs";
const EVIDENCE_DIR = "../docs/pstack/ui-final-replica/evidence/native";
const MAIN_TITLE = "NSH slice one fixture";
const SECOND_TITLE = "NSH slice one fixture case 2";

const openReal = async (): Promise<OpenedApp> => {
  await seedMacStore({ second: true, relation: true });
  return open("../App.tsx", {
    width: 1440,
    height: 900,
    platform: "macos",
    network: "live",
  });
};

const hasPrefix = (app: OpenedApp, prefix: string): boolean =>
  app.texts().some((t) => t.startsWith(prefix));
const hasText = (app: OpenedApp, text: string): boolean =>
  app.texts().some((t) => t === text);
const textCount = (app: OpenedApp, text: string): number =>
  app.texts().filter((t) => t === text).length;
const waitForPrefix = async (app: OpenedApp, prefix: string): Promise<void> => {
  await app.waitUntil(() => hasPrefix(app, prefix), { timeout: 15000 });
};
const waitForText = async (app: OpenedApp, text: string): Promise<void> => {
  await app.waitUntil(() => hasText(app, text), { timeout: 15000 });
};
const hasWhiteLabel = (app: OpenedApp, selector: string): boolean =>
  app.spanStyle(selector).color.toLowerCase().startsWith("#ffffff");

const requireMainItem = async (app: OpenedApp): Promise<void> => {
  await app.press("id:nav-library-button");
  await app.press(MAIN_TITLE);
  await app.press("id:detail-read-button");
  await waitForPrefix(app, "Opened:");
  await app.waitFor("id:reader-text-0");
  await app.waitFor("id:inspector-tabs");
};

async function captureFixture(app: OpenedApp, path: string): Promise<void> {
  await app.press("id:capture-button");
  await app.waitUntil(() => hasText(app, "Capture a URL"), {
    timeout: 15000,
  });
  await app.type("label:URL", path);
  await app.press("id:capture-submit-button");
  await app.waitUntil(
    () => hasPrefix(app, "Captured:") || hasText(app, "Already in your library"),
    { timeout: 15000 },
  );
}

test(
  "macOS Tags create-and-assign, duplicate, rename, remove, merge and confirmed delete",
  async () => {
    const app = await openReal();
    await requireMainItem(app);
    await app.press("id:inspector-tab-tags");
    const stamp = Date.now();
    const alpha = `macos alpha ${stamp}`;
    const beta = `macos beta ${stamp}`;
    const gamma = `macos gamma ${stamp}`;
    const disposable = `macos disposable ${stamp}`;

    await app.type("label:New tag name", alpha);
    await app.press("id:tag-add-button");
    await waitForPrefix(app, `Tag added: ${alpha}`);
    await waitForText(app, alpha);
    expect(textCount(app, alpha)).toBe(1);
    expect(hasText(app, "human")).toBe(true);

    await app.type("label:New tag name", alpha);
    await app.press("id:tag-add-button");
    await waitForPrefix(app, `Tag added: ${alpha}`);
    await app.waitUntil(() => textCount(app, alpha) === 1, { timeout: 15000 });

    await app.type("label:New tag name", beta);
    await app.press("id:tag-add-button");
    await waitForPrefix(app, `Tag added: ${beta}`);
    await waitForText(app, beta);

    await app.press(`label:Rename tag: ${beta}`);
    await app.waitFor("id:tag-rename-editor");
    await app.keyboard.press("mod+a");
    await app.type("label:Rename tag to", gamma);
    await app.press("id:tag-rename-save-button");
    await waitForPrefix(app, `Tag renamed: ${gamma}`);
    await waitForText(app, gamma);
    expect(hasText(app, beta)).toBe(false);

    await app.press(`label:Remove tag: ${alpha} from this item`);
    await waitForPrefix(app, "Tag removed from this item");
    await app.waitUntil(() => !hasText(app, alpha), { timeout: 15000 });

    await app.press(`label:Merge tag: ${gamma} into another tag`);
    await app.waitFor("id:tag-merge-editor");
    await app.press(`label:Merge ${gamma} into ${alpha}`);
    await waitForPrefix(app, `Merged ${gamma} into ${alpha}`);
    await app.waitUntil(() => !hasText(app, gamma), { timeout: 15000 });
    expect(textCount(app, alpha)).toBe(1);

    await app.type("label:New tag name", disposable);
    await app.press("id:tag-add-button");
    await waitForPrefix(app, `Tag added: ${disposable}`);
    await app.press(`label:Delete tag: ${disposable}`);
    await app.waitFor("id:tag-delete-confirm");
    expect(hasText(app, disposable)).toBe(true);
    expect(
      hasWhiteLabel(app, "id:tag-delete-confirm-button >> text:Delete tag"),
    ).toBe(true);
    await app.screenshot(`${EVIDENCE_DIR}/tags-delete-confirm-1440x900.png`);
    await app.press("id:tag-delete-confirm-button");
    await waitForPrefix(app, "Tag deleted");
    await app.waitUntil(() => !hasText(app, disposable), { timeout: 15000 });
    expect(hasText(app, alpha)).toBe(true);
    await app.screenshot(`${LOG_DIR}/tags-relations-macos-tags.png`);
  },
  120000,
);

test(
  "macOS Relations suggest from Details, then pin one and dismiss another",
  async () => {
    const app = await openReal();
    await requireMainItem(app);
    await captureFixture(app, "http://127.0.0.1:8934/article-2");
    await requireMainItem(app);
    await app.press("id:inspector-tab-relations");

    const stamp = Date.now();
    const rationale = `macos relation rationale ${stamp}`;
    const evidence = `macos relation evidence ${stamp}`;
    const secondRationale = `macos second rationale ${stamp}`;
    const secondEvidence = `macos second evidence ${stamp}`;

    await app.press(`label:Relation target: ${SECOND_TITLE}`);
    await app.press("label:Relation type: extends");
    await app.type("label:Relation rationale", rationale);
    await app.type("label:Relation evidence", evidence);
    await app.press("id:relation-suggest-button");
    await waitForPrefix(app, "Relation suggested");
    await waitForText(app, rationale);
    expect(hasText(app, `→ ${SECOND_TITLE}`)).toBe(true);
    expect(hasText(app, "extends · suggested")).toBe(true);
    expect(hasText(app, evidence)).toBe(true);

    await app.press(`label:Pin relation: extends ${SECOND_TITLE}`);
    await waitForPrefix(app, "Relation pinned");
    await waitForText(app, "extends · pinned");

    await app.press("label:Relation type: contradicts");
    await app.type("label:Relation rationale", secondRationale);
    await app.type("label:Relation evidence", secondEvidence);
    await app.press("id:relation-suggest-button");
    await waitForPrefix(app, "Relation suggested");
    await waitForText(app, secondRationale);
    expect(hasText(app, "contradicts · suggested")).toBe(true);

    await app.press(`label:Dismiss relation: contradicts ${SECOND_TITLE}`);
    await waitForPrefix(app, "Relation dismissed");
    await waitForText(app, "contradicts · dismissed");
    expect(hasText(app, secondRationale)).toBe(true);
    await app.screenshot(`${LOG_DIR}/tags-relations-macos-relations.png`);
  },
  120000,
);

test(
  "macOS relation citation activation paints exactly its stored range",
  async () => {
    const app = await openReal();
    await requireMainItem(app);
    await app.press("id:inspector-tab-relations");
    await waitForText(app, "Seeded macOS citation relation");
    const citedSelector = "id:reader-text-0 >> text:citation target";
    const neighbourSelector = "id:reader-text-0 >> text:OMEGA";
    const inactive = app.spanStyle(citedSelector).backgroundColor ?? null;
    const inactiveNeighbour =
      app.spanStyle(neighbourSelector).backgroundColor ?? null;
    await app.press("label:Show relation citation: citation target");
    await waitForPrefix(app, "Showing citation: citation target");
    await app.wait(600);
    const active = app.spanStyle(citedSelector).backgroundColor ?? null;
    expect(active).toBeTruthy();
    expect(active).not.toBe(inactive);
    expect(app.spanStyle(neighbourSelector).backgroundColor ?? null).toBe(
      inactiveNeighbour,
    );
    await app.screenshot(`${LOG_DIR}/tags-relations-macos-citation.png`);
  },
  90000,
);

test(
  "macOS Agent delete proposal shows its reason and confirming deletes only the tag",
  async () => {
    await seedMacStore({ second: true, deleteProposal: true });
    const app = await open("../App.tsx", {
      width: 1440,
      height: 900,
      platform: "macos",
      network: "live",
    });
    await requireMainItem(app);
    await app.press("id:inspector-tab-tags");
    await app.waitFor("id:tag-delete-proposals");
    await waitForText(app, "Tag deletion proposals");
    await waitForText(app, `Delete tag ${PROPOSAL_TAG_NAME}?`);
    await waitForText(app, PROPOSAL_REASON);
    expect(hasText(app, PROPOSAL_TAG_NAME)).toBe(true);
    const before = await openMacStore();
    const item = (await before.listItems()).find(
      (row) => row.title === MAIN_TITLE,
    );
    if (!item) throw new Error("main item is missing");
    const proposedTag = (await before.listTags()).find(
      (tag) => tag.name === PROPOSAL_TAG_NAME,
    );
    if (!proposedTag) throw new Error("proposal tag is missing");
    const proposal = (await before.listTagDeleteProposals()).find(
      (row) => row.tagId === proposedTag.id,
    );
    if (!proposal) throw new Error("open proposal is missing");
    expect(
      (await before.listTagAssignments({ resourceId: item.id })).some(
        (row) => row.tagId === proposedTag.id,
      ),
    ).toBe(true);
    expect(
      hasWhiteLabel(
        app,
        "id:tag-delete-proposal-confirm-0 >> text:Confirm delete",
      ),
    ).toBe(true);
    await app.screenshot(`${LOG_DIR}/tags-relations-macos-proposal-before.png`);
    await app.press(`label:Confirm deleting tag: ${PROPOSAL_TAG_NAME}`);
    await waitForPrefix(app, `Tag deleted: ${PROPOSAL_TAG_NAME}`);
    await app.waitUntil(() => !hasText(app, PROPOSAL_TAG_NAME), {
      timeout: 15000,
    });
    await app.waitUntil(() => app.layout("id:tag-delete-proposals") === null, {
      timeout: 15000,
    });
    expect(hasText(app, MAIN_TITLE)).toBe(true);
    await app.screenshot(`${LOG_DIR}/tags-relations-macos-proposal.png`);

    const stored = await openMacStore();
    expect(
      (await stored.listTags()).some((tag) => tag.id === proposedTag.id),
    ).toBe(false);
    expect(
      (await stored.listTagAssignments({ resourceId: item.id })).some(
        (row) => row.tagId === proposedTag.id,
      ),
    ).toBe(false);
    expect(await stored.listTagDeleteProposals()).toEqual([]);
    const resolved = (
      await stored.listTagDeleteProposals({ openOnly: false })
    ).find((row) => row.id === proposal.id);
    expect(resolved?.resolvedAtMs).not.toBeNull();
    const snapshot = await stored.readerSnapshot(item.id);
    expect(snapshot.item.title).toBe(MAIN_TITLE);
    expect(snapshot.blocks.length).toBeGreaterThan(0);
  },
  120000,
);
