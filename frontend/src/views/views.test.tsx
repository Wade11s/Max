import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Item, ReviewView, TimelineView as TimelineData, TodayView as TodayData } from "../mygo";
import { TodayView } from "./TodayView";
import { TimelineView } from "./TimelineView";

const item: Item = {
  id: "ci_1",
  type: "paper",
  title: "Local-first software",
  author: "Martin Kleppmann",
  source: "arXiv",
  canonicalUrl: "https://arxiv.org/abs/1806.10254",
  readingState: "reading",
  completion: "",
  progressBps: 5000,
  archived: false,
  shortlisted: true,
  extractionState: "succeeded",
  readable: true,
  canRetry: false,
  readingMinutes: 42,
  relationPinned: 0,
  relationSuggested: 0,
  acquiredAt: "2026-02-09T09:00:00Z",
  versionId: "cv_1",
  versionOrdinal: 1,
};

const review: ReviewView = {
  from: "2026-02-09T00:00:00Z",
  to: "2026-02-11T12:00:00Z",
  saved: 3,
  finished: 1,
  skimmed: 1,
  archived: 1,
  stale: 2,
  staleDays: 30,
};

const today: TodayData = {
  recommendations: [],
  entries: [
    { item, source: "continue" },
    { item: { ...item, id: "ci_2", title: "Shortlisted paper" }, source: "shortlist" },
  ],
  hidden: [{ item: { ...item, id: "ci_3", title: "Hidden paper" }, source: "shortlist" }],
  totalMinutes: 84,
  staleDays: 30,
};

const noop = () => {};

describe("Today and Timeline views", () => {
  it("renders the queue with source labels, estimate, review counts, and hidden items", () => {
    const html = renderToStaticMarkup(
      <TodayView
        today={today}
        review={review}
        loading={false}
        busy={false}
        onOpen={noop}
        onSelect={noop}
        selectedId={null}
        onMove={noop}
        onHide={noop}
        onUnhide={noop}
        onShortlist={noop}
        onStaleDays={noop}
        onCapture={noop}
        onDismissRecommendation={noop}
      />,
    );
    expect(html.match(/class="today-row/g)).toHaveLength(2);
    expect(html).toContain("Continue reading");
    expect(html).toContain("1 h 24 min total");
    expect(html).toContain("data-review-count=\"stale\"");
    expect(html).toContain("Hidden from Today (1)");
    expect(html).toContain("Hidden paper");
    expect(html).toContain("never clears its Shortlist mark");
  });

  it("renders acquisition weeks and completion history", () => {
    const timeline: TimelineData = {
      mode: "acquisition",
      from: "2026-02-09T00:00:00Z",
      to: "2026-02-16T00:00:00Z",
      weeks: [
        {
          start: "2026-02-09T00:00:00Z",
          saved: 2,
          remaining: 1,
          days: [
            {
              day: "2026-02-09T00:00:00Z",
              saved: 2,
              remaining: 1,
              entries: [{ item, day: "2026-02-09T00:00:00Z" }],
            },
          ],
        },
      ],
      completion: [],
      hasMore: false,
    };
    const html = renderToStaticMarkup(
      <TimelineView
        timeline={timeline}
        mode="acquisition"
        weeks={4}
        loading={false}
        onMode={noop}
        onWeeks={noop}
        onLoadMore={noop}
        onOpen={noop}
        onSelect={noop}
        selectedId={null}
        onCapture={noop}
      />,
    );
    expect(html).toContain("2 saved · 1 remaining");
    expect(html).toContain("Local-first software");
    expect(html).toContain("Completion history");

    const completion = renderToStaticMarkup(
      <TimelineView
        timeline={{ ...timeline, mode: "completion", completion: [{ item, completion: "skimmed", at: "2026-02-10T10:00:00Z" }] }}
        mode="completion"
        weeks={4}
        loading={false}
        onMode={noop}
        onWeeks={noop}
        onLoadMore={noop}
        onOpen={noop}
        onSelect={noop}
        selectedId={null}
        onCapture={noop}
      />,
    );
    expect(completion).toContain("Skimmed");
    expect(completion).toContain("1 completed");
  });
});
