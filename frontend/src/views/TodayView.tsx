import { useEffect, useState } from "react";
import type { ReviewView, TodayItem, TodayView } from "../mygo";
import { formatDay, hostLabel, readingStateLabel, readingTime, totalReadingTime, typeLabel } from "../format";

type Props = {
  today: TodayView | null;
  review: ReviewView | null;
  loading: boolean;
  busy: boolean;
  onOpen: (id: string) => void;
  onSelect: (id: string) => void;
  selectedId: string | null;
  onMove: (id: string, delta: number) => void;
  onHide: (id: string) => void;
  onUnhide: (id: string) => void;
  onShortlist: (item: TodayItem, on: boolean) => void;
  onStaleDays: (days: number) => void;
  onCapture: () => void;
  onDismissRecommendation: (recommendationID: string) => void;
};

export function TodayView({
  today,
  review,
  loading,
  busy,
  onOpen,
  onSelect,
  selectedId,
  onMove,
  onHide,
  onUnhide,
  onShortlist,
  onStaleDays,
  onCapture,
  onDismissRecommendation,
}: Props) {
  const [staleDays, setStaleDays] = useState("30");
  useEffect(() => {
    if (review) {
      setStaleDays(String(review.staleDays));
    }
  }, [review?.staleDays]);
  const entries = today?.entries ?? [];
  const recommendations = today?.recommendations ?? [];
  return (
    <div className="today-wrap">
      <section className="review-strip" aria-label="Weekly review">
        <div className="review-head">
          <div>
            <p className="eyebrow">Weekly review</p>
            <h2>{totalReadingTime(today?.totalMinutes ?? 0)}</h2>
            <p className="muted-copy">
              {review
                ? `This week from ${formatDay(review.from)}. No streaks, no deadlines.`
                : "Your week at a glance."}
            </p>
          </div>
          <label className="stale-threshold">
            <span>Stale after</span>
            <input
              aria-label="Stale threshold in days"
              type="number"
              min={1}
              max={365}
              value={staleDays}
              onChange={(event) => setStaleDays(event.target.value)}
            />
            <span>days</span>
            <button
              type="button"
              className="secondary small"
              disabled={busy || Number(staleDays) === review?.staleDays}
              onClick={() => onStaleDays(Number(staleDays))}
            >
              Save
            </button>
          </label>
        </div>
        <dl className="review-counts">
          {[
            ["Saved", review?.saved ?? 0],
            ["Finished", review?.finished ?? 0],
            ["Skimmed", review?.skimmed ?? 0],
            ["Archived", review?.archived ?? 0],
            ["Stale", review?.stale ?? 0],
          ].map(([label, count]) => (
            <div key={String(label)}>
              <dt>{label}</dt>
              <dd data-review-count={String(label).toLowerCase()}>{count}</dd>
            </div>
          ))}
        </dl>
      </section>

      <p className="muted-copy">Removing an item here never clears its Shortlist mark.</p>

      {!loading && entries.length === 0 ? (
        <div className="empty-state">
          <p className="eyebrow">Today</p>
          <h2>Nothing queued right now</h2>
          <p>
            Open an item to start reading, or shortlist something from Inbox or Library.
            Today works without an Agent.
          </p>
          <button type="button" className="primary" onClick={onCapture}>
            Capture something to read
          </button>
        </div>
      ) : (
        <ul className="today-list">
          {entries.map((entry, index) => (
            <li key={entry.item.id}>
              <div
                className={`today-row${selectedId === entry.item.id ? " selected" : ""}`}
                data-item-id={entry.item.id}
                onClick={() => onSelect(entry.item.id)}
                onDoubleClick={() => onOpen(entry.item.id)}
              >
                <div className="today-order">
                  <button
                    type="button"
                    className="ghost icon"
                    aria-label={`Move ${entry.item.title} up`}
                    data-action="move-up"
                    disabled={busy || index === 0}
                    onClick={(event) => {
                      event.stopPropagation();
                      onMove(entry.item.id, -1);
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="ghost icon"
                    aria-label={`Move ${entry.item.title} down`}
                    data-action="move-down"
                    disabled={busy || index === entries.length - 1}
                    onClick={(event) => {
                      event.stopPropagation();
                      onMove(entry.item.id, 1);
                    }}
                  >
                    ↓
                  </button>
                </div>
                <div className="today-body">
                  <div className="row-meta">
                    <span className="source-chip">
                      {entry.source === "continue" ? "Continue reading" : "Shortlist"}
                    </span>
                    <span className="type-label">{typeLabel(entry.item.type)}</span>
                    <span>{hostLabel(entry.item)}</span>
                    <span>{readingTime(entry.item.readingMinutes)}</span>
                    <span>{readingStateLabel(entry.item.readingState)}</span>
                  </div>
                  {/* The title is the keyboard control; the row is a mouse target only, so the
                      order and action buttons are siblings, not buttons nested in a button. */}
                  <h3 className="row-title">
                    <button
                      type="button"
                      className="row-select"
                      data-action="select-item"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(entry.item.id);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          onOpen(entry.item.id);
                        }
                      }}
                    >
                      {entry.item.title}
                    </button>
                  </h3>
                  <p className="row-sub">
                    {entry.item.author && <span>{entry.item.author}</span>}
                    {entry.item.completion && <span>{entry.item.completion}</span>}
                    {entry.item.progressBps > 0 && entry.item.progressBps < 10000 && (
                      <span>{Math.round(entry.item.progressBps / 100)}% read</span>
                    )}
                  </p>
                </div>
                <div className="today-actions">
                  <div className="today-secondary-actions">
                  <button
                    type="button"
                    className="secondary small"
                    data-action="today-shortlist"
                    disabled={busy}
                    onClick={(event) => {
                      event.stopPropagation();
                      onShortlist(entry, !entry.item.shortlisted);
                    }}
                  >
                    {entry.item.shortlisted ? "Unshortlist" : "Shortlist"}
                  </button>
                  </div>
                  <button
                    type="button"
                    className="ghost small"
                    data-action="hide-today"
                    disabled={busy}
                    onClick={(event) => {
                      event.stopPropagation();
                      onHide(entry.item.id);
                    }}
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    className="secondary small"
                    data-action="today-open"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(entry.item.id);
                    }}
                  >
                    Read
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <section className="today-recommendations" aria-label="Agent recommendations" data-today-recommendations>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Agent recommendations</p>
            <h2>Suggested next reading</h2>
          </div>
          <p className="muted-copy">
            Only relation tasks create these. They stay separate from Continue Reading and
            never change Shortlist.
          </p>
        </div>
        {recommendations.length === 0 ? (
          <p className="muted-copy" data-empty-recommendations="true">
            No Agent recommendations yet. Run Find connections on an item to ask for prior
            reading.
          </p>
        ) : (
          <ul className="recommendation-list">
            {recommendations.map((entry) => (
              <li key={entry.recommendationId || entry.item.id} data-recommendation-id={entry.item.id}>
                <div>
                  <h3 className="row-title">{entry.item.title}</h3>
                  <p className="row-sub">{entry.reason || "Suggested by a relation task"}</p>
                  <div className="row-meta">
                    <span className="type-label">{typeLabel(entry.item.type)}</span>
                    <span>{readingTime(entry.item.readingMinutes)}</span>
                    <span>{readingStateLabel(entry.item.readingState)}</span>
                  </div>
                </div>
                <div className="today-actions">
                  <button
                    type="button"
                    className="secondary small"
                    data-action="dismiss-recommendation"
                    disabled={busy}
                    onClick={() => onDismissRecommendation(entry.recommendationId ?? "")}
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    className="secondary small"
                    data-action="open-recommendation"
                    onClick={() => onOpen(entry.item.id)}
                  >
                    Read
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {today && today.hidden.length > 0 && (
        <details className="hidden-today">
          <summary>Hidden from Today ({today.hidden.length})</summary>
          <ul>
            {today.hidden.map((entry) => (
              <li key={entry.item.id} data-item-id={entry.item.id}>
                <span>{entry.item.title}</span>
                <button
                  type="button"
                  className="secondary small"
                  data-action="unhide-today"
                  disabled={busy}
                  onClick={() => onUnhide(entry.item.id)}
                >
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
