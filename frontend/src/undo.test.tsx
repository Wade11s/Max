// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({ api: {} }));
const { runUndo } = await import("./App");

describe("toast Undo", () => {
  it("waits for the action it reverses before sending the undo", async () => {
    const order: string[] = [];
    let land: () => void = () => {};
    const after = new Promise<void>((resolve) => (land = () => { order.push("archive landed"); resolve(); }));
    const undo = vi.fn(async () => { order.push("unarchive sent"); });
    const pending = runUndo({ message: "Archived", after, undo });
    await Promise.resolve();
    expect(undo).not.toHaveBeenCalled();
    land();
    await pending;
    expect(order).toEqual(["archive landed", "unarchive sent"]);
  });

  it("still undoes when the action it reverses failed", async () => {
    const undo = vi.fn(async () => {});
    await runUndo({ message: "Archived", after: Promise.reject(new Error("offline")), undo });
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("returns focus to the opener, or to the restored row when the opener is gone", async () => {
    const opener = document.createElement("button");
    const row = document.createElement("div");
    row.tabIndex = 0;
    row.dataset.itemId = "ci_1";
    document.body.append(opener, row);
    await runUndo({ message: "Archived", undo: async () => {}, opener, focusId: "ci_1" });
    expect(document.activeElement).toBe(opener);
    opener.remove();
    (document.activeElement as HTMLElement | null)?.blur();
    await runUndo({ message: "Archived", undo: async () => {}, opener, focusId: "ci_1" });
    expect(document.activeElement).toBe(row);
    row.remove();
  });
});
