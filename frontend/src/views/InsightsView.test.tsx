// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InsightsView as InsightsData } from "../mygo";
import { InsightsView } from "./InsightsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const buckets = ["lt1d", "1to7d", "7to30d", "30to90d", "gt90d"];
const weeks = (last: { saved: number; read: number; skimmed: number }) =>
  Array.from({ length: 12 }, (_, i) => ({
    start: new Date(Date.UTC(2026, 9, 5 + 7 * i)).toISOString(),
    ...(i === 11 ? last : { saved: 0, read: 0, skimmed: 0 }),
  }));
const data = (last: { saved: number; read: number; skimmed: number }, ages: number[]): InsightsData => ({
  now: "2026-12-23T00:00:00Z",
  weeks: weeks(last),
  ages: ages.map((count, i) => ({ bucket: buckets[i]!, count })),
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("Insights", () => {
  it("shows empty states and a capture action on first launch", () => {
    const onCapture = vi.fn();
    act(() => root.render(<InsightsView insights={data({ saved: 0, read: 0, skimmed: 0 }, [0, 0, 0, 0, 0])} loading={false} onCapture={onCapture} />));
    expect(container.querySelector("[data-chart-empty='flow']")).not.toBeNull();
    expect(container.querySelector("[data-chart-empty='age']")).not.toBeNull();
    expect(container.querySelector("svg")).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>("[data-empty='insights'] button")!.click());
    expect(onCapture).toHaveBeenCalled();
  });

  it("names each chart with its numbers and keeps an equivalent table", () => {
    act(() => root.render(<InsightsView insights={data({ saved: 25, read: 1, skimmed: 1 }, [25, 0, 0, 2, 1])} loading={false} onCapture={() => {}} />));
    const flow = container.querySelector("[data-chart='flow']");
    expect(flow?.getAttribute("role")).toBe("img");
    expect(flow?.getAttribute("aria-label")).toBe("Over 12 weeks you saved 25 and finished 2.");
    expect(container.querySelector("[data-chart='age']")?.getAttribute("aria-label")).toBe("3 of 28 unread items are older than 30 days.");
    const tables = container.querySelectorAll(".chart-data table");
    expect(tables).toHaveLength(2);
    expect(tables[0]!.querySelectorAll("tbody tr")).toHaveLength(12);
    // Every week has a tick, empty weeks included, and the plot names its scale.
    expect(flow!.querySelectorAll("[data-chart-tick]")).toHaveLength(12);
    expect(container.querySelector("[data-chart-ymax]")?.textContent).toBe("25");
    // The age legend explains both colours it draws.
    const ageLegend = container.querySelectorAll(".chart-legend")[1]!;
    expect(ageLegend.querySelector(".chart-swatch.context")?.parentElement?.textContent).toBe("Up to 30 days 25");
    expect(ageLegend.querySelector(".chart-swatch.focus")?.parentElement?.textContent).toBe("Older than 30 days 3");
    expect(container.querySelector("[data-empty='insights']")).toBeNull();
  });

  it("moves a week chip with the arrow keys and clears it on Escape", () => {
    act(() => root.render(<InsightsView insights={data({ saved: 4, read: 2, skimmed: 0 }, [4, 0, 0, 0, 0])} loading={false} onCapture={() => {}} />));
    const flow = container.querySelector<SVGSVGElement>("[data-chart='flow']")!;
    expect(flow.getAttribute("tabindex")).toBe("0");
    const key = (k: string) => act(() => { flow.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    key("ArrowLeft");
    expect(container.querySelector("[data-chart-chip]")?.textContent).toContain("saved 4 · finished 2");
    key("ArrowLeft");
    expect(container.querySelector("[data-chart-chip]")?.textContent).toContain("saved 0");
    key("Escape");
    expect(container.querySelector("[data-chart-chip]")).toBeNull();
  });
});
