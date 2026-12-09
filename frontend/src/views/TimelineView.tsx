import { useState } from "react";
import type { CompletionEntry, TimelineView as TimelineData } from "../mygo";
import {
  completionLabel,
  formatDay,
  formatWeek,
  hostLabel,
  readingTime,
  typeLabel,
} from "../format";

type Props = {
  timeline: TimelineData | null;
  mode: "acquisition" | "completion";
  weeks: number;
  loading: boolean;
  onMode: (mode: "acquisition" | "completion") => void;
  onWeeks: (weeks: number) => void;
  onLoadMore: () => void;
  onOpen: (id: string) => void;
  onSelect: (id: string) => void;
  selectedId: string | null;
  onCapture: () => void;
};

function weekStart(iso: string): string {
  const date = new Date(iso);
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (day.getDay() + 6) % 7;
  day.setDate(day.getDate() - offset);
  return day.toISOString();
}

function groupCompletion(entries: CompletionEntry[]): { start: string; entries: CompletionEntry[] }[] {
  const groups: { start: string; entries: CompletionEntry[] }[] = [];
  for (const entry of entries) {
    const start = weekStart(entry.at);
    const last = groups[groups.length - 1];
    if (last && last.start === start) {
      last.entries.push(entry);
    } else {
      groups.push({ start, entries: [entry] });
    }
  }
  return groups;
}

function EmptyWeeks({
  weeks,
}: {
  weeks: TimelineData["weeks"];
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className="timeline-week empty-run" data-empty-weeks>
      <button
        type="button"
        className="ghost"
        data-empty-run-toggle
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "Hide" : "Show"} {weeks.length} weeks with no captures · {formatWeek(weeks[0]!.start)} – {formatWeek(weeks[weeks.length - 1]!.start)}
      </button>
      {open && (
        <div className="empty-week-list">
          {weeks.map((week) => (
            <div key={week.start} data-empty-week={week.start}>
              <p className="eyebrow">Week of {formatWeek(week.start)}</p>
              <p className="muted-copy">No captures this week.</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function TimelineView({
  timeline,
  mode,
  weeks,
  loading,
  onMode,
  onWeeks,
  onLoadMore,
  onOpen,
  onSelect,
  selectedId,
  onCapture,
}: Props) {
  const empty =
    !loading &&
    (mode === "acquisition"
      ? (timeline?.weeks.every((week) => week.saved === 0) ?? true)
      : (timeline?.completion.length ?? 0) === 0);
  return (
    <div className="timeline-wrap">
      <div className="filter-bar" role="toolbar" aria-label="Timeline mode">
        <div className="segmented" role="group" aria-label="Timeline mode">
          <button
            type="button"
            className={mode === "acquisition" ? "segment active" : "segment"}
            aria-pressed={mode === "acquisition"}
            onClick={() => onMode("acquisition")}
          >
            Acquired
          </button>
          <button
            type="button"
            className={mode === "completion" ? "segment active" : "segment"}
            aria-pressed={mode === "completion"}
            onClick={() => onMode("completion")}
          >
            Completion history
          </button>
        </div>
        <label className="state-filter">
          <span className="visually-hidden">Weeks</span>
          <select value={String(weeks)} onChange={(event) => onWeeks(Number(event.target.value))}>
            {[4, 8, 12, 26].map((choice) => (
              <option key={choice} value={choice}>
                {choice} weeks
              </option>
            ))}
          </select>
        </label>
      </div>

      {empty ? (
        <div className="empty-state">
          <p className="eyebrow">Timeline</p>
          <h2>{mode === "acquisition" ? "No captures in this window" : "No completions yet"}</h2>
          <p>
            Timeline groups acquisitions by week and day, and keeps finish history after a
            Reopen.
          </p>
          <button type="button" className="primary" onClick={onCapture}>
            Capture an item
          </button>
        </div>
      ) : mode === "acquisition" ? (
        <div className="timeline-weeks">
          {(timeline?.weeks ?? []).map((week, index, all) => {
            if (!week) {
              return null;
            }
            const empty = week.saved === 0;
            if (empty) {
              const start = index;
              let end = index;
              while (end + 1 < all.length && all[end + 1]!.saved === 0) {
                end++;
              }
              return (
                <EmptyWeeks
                  key={week.start}
                  weeks={all.slice(start, end + 1)}
                />
              );
            }
            return (
            <section className="timeline-week" key={week.start} data-week={week.start}>
              <header>
                <div>
                  <p className="eyebrow">Week of {formatWeek(week.start)}</p>
                  <h2>
                    {week.saved} saved · {week.remaining} remaining
                  </h2>
                </div>
              </header>
              <div className="timeline-days">
                {(week.days.length > 0 ? week.days : []).map((day) => (
                  <div className="timeline-day" key={day.day} data-day={day.day}>
                    <div className="day-head">
                      <span>{formatDay(day.day)}</span>
                      <span className="muted-copy">
                        {day.saved} saved · {day.remaining} remaining
                      </span>
                    </div>
                    <ul className="timeline-items">
                      {day.entries.map((entry) => (
                        <li key={entry.item.id}>
                          <button
                            type="button"
                            className={
                              selectedId === entry.item.id
                                ? "timeline-item selected"
                                : "timeline-item"
                            }
                            data-item-id={entry.item.id}
                            onClick={() => onSelect(entry.item.id)}
                            onDoubleClick={() => onOpen(entry.item.id)}
                          >
                            <span className="type-label">{typeLabel(entry.item.type)}</span>
                            <span className="timeline-title">{entry.item.title}</span>
                            <span className="timeline-meta">
                              {hostLabel(entry.item)} · {readingTime(entry.item.readingMinutes)} ·{" "}
                              {entry.item.readingState}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {week.days.length === 0 && <p className="muted-copy">No captures this week.</p>}
              </div>
            </section>
            );
          })}
        </div>
      ) : (
        <div className="timeline-weeks">
          {groupCompletion(timeline?.completion ?? []).map((group) => (
            <section className="timeline-week" key={group.start} data-week={group.start}>
              <header>
                <div>
                  <p className="eyebrow">Week of {formatWeek(group.start)}</p>
                  <h2>{group.entries.length} completed</h2>
                </div>
              </header>
              <ul className="completion-list">
                {group.entries.map((entry) => (
                  <li key={`${entry.item.id}-${entry.at}`}>
                    <button
                      type="button"
                      className={selectedId === entry.item.id ? "timeline-item selected" : "timeline-item"}
                      data-item-id={entry.item.id}
                      onClick={() => onSelect(entry.item.id)}
                      onDoubleClick={() => onOpen(entry.item.id)}
                    >
                      <span className="completion-label">{completionLabel(entry.completion)}</span>
                      <span className="timeline-title">{entry.item.title}</span>
                      <span className="timeline-meta">
                        {formatDay(entry.at)} · {hostLabel(entry.item)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {mode === "completion" && timeline?.hasMore && (
        <button type="button" className="secondary more-button" onClick={onLoadMore} disabled={loading} aria-busy={loading}>
          {loading ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}
