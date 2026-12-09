import { useState } from "react";
import type { InsightsView as InsightsData } from "../mygo";

type Props = {
  insights: InsightsData | null;
  loading: boolean;
  onCapture: () => void;
};

// Chart geometry is in SVG user units; the SVG scales to its container width.
const W = 360;
const H = 120;
const AXIS = 16;

const AGE_LABELS: Record<string, string> = {
  lt1d: "Under a day",
  "1to7d": "1 to 7 days",
  "7to30d": "7 to 30 days",
  "30to90d": "30 to 90 days",
  gt90d: "Over 90 days",
};

function weekLabel(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
}

function WeeklyFlow({ weeks }: { weeks: InsightsData["weeks"] }) {
  const [focus, setFocus] = useState<number | null>(null);
  const saved = weeks.reduce((n, w) => n + w.saved, 0);
  const finished = weeks.reduce((n, w) => n + w.read + w.skimmed, 0);
  const name = `Over ${weeks.length} weeks you saved ${saved} and finished ${finished}.`;
  if (saved + finished === 0) {
    return (
      <p className="chart-empty" data-chart-empty="flow">
        Nothing saved or finished yet. Capture an item and finish it to start this chart.
      </p>
    );
  }
  const max = Math.max(1, ...weeks.map((w) => Math.max(w.saved, w.read + w.skimmed)));
  const slot = W / weeks.length;
  const bar = slot * 0.36;
  const plot = H - AXIS;
  const active = focus === null ? null : weeks[focus];
  const move = (delta: number) =>
    setFocus((i) => Math.min(weeks.length - 1, Math.max(0, (i ?? weeks.length) + delta)));
  return (
    <>
      <div className="chart-legend">
        <span>
          <i className="chart-swatch focus" aria-hidden="true" />
          Finished <b>{finished}</b>
        </span>
        <span>
          <i className="chart-swatch context" aria-hidden="true" />
          Saved <b>{saved}</b>
        </span>
      </div>
      <div className="chart-plot">
      <span className="chart-ymax" aria-hidden="true" data-chart-ymax>
        {max}
      </span>
      <svg
        className="chart-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={name}
        tabIndex={0}
        data-chart="flow"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            move(event.key === "ArrowLeft" ? -1 : 1);
          } else if (event.key === "Escape") {
            setFocus(null);
          }
        }}
        onBlur={() => setFocus(null)}
        onPointerLeave={() => setFocus(null)}
      >
        {weeks.map((w, i) => {
          const f = w.read + w.skimmed;
          const x = i * slot + slot * 0.12;
          const hs = (plot * w.saved) / max;
          const hf = (plot * f) / max;
          return (
            <g key={w.start} onPointerEnter={() => setFocus(i)} data-week={w.start}>
              <rect x={i * slot} y={0} width={slot} height={plot} className="chart-hit" />
              {focus === i && <rect x={i * slot} y={0} width={slot} height={plot} className="chart-crosshair" />}
              <rect x={x} y={plot - hs} width={bar} height={hs} className="chart-bar context" />
              <rect x={x + bar + slot * 0.04} y={plot - hf} width={bar} height={hf} className="chart-bar focus" />
            </g>
          );
        })}
        <line x1={0} x2={W} y1={0.5} y2={0.5} className="chart-grid" />
        {weeks.map((w, i) => (
          <line
            key={`tick-${w.start}`}
            x1={i * slot + slot / 2}
            x2={i * slot + slot / 2}
            y1={plot}
            y2={plot + 4}
            className="chart-tick"
            data-chart-tick
          />
        ))}
        <line x1={0} x2={W} y1={plot} y2={plot} className="chart-baseline" />
      </svg>
      </div>
      <div className="chart-axis" aria-hidden="true">
        <span>{weekLabel(weeks[0]?.start ?? "")}</span>
        {active ? (
          <span className="chart-chip" data-chart-chip>
            Week of {weekLabel(active.start)} · saved {active.saved} · finished {active.read + active.skimmed}
          </span>
        ) : null}
        <span>This week</span>
      </div>
      <p className="visually-hidden" aria-live="polite">
        {active
          ? `Week of ${weekLabel(active.start)}: saved ${active.saved}, read ${active.read}, skimmed ${active.skimmed}.`
          : ""}
      </p>
      <details className="chart-data">
        <summary>Show data</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              <th scope="col">Saved</th>
              <th scope="col">Read</th>
              <th scope="col">Skimmed</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.start}>
                <th scope="row">{weekLabel(w.start)}</th>
                <td>{w.saved}</td>
                <td>{w.read}</td>
                <td>{w.skimmed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

function UnreadAge({ ages }: { ages: InsightsData["ages"] }) {
  const total = ages.reduce((n, a) => n + a.count, 0);
  const old = ages.slice(3).reduce((n, a) => n + a.count, 0);
  if (total === 0) {
    return (
      <p className="chart-empty" data-chart-empty="age">
        Nothing waiting to be read. Captured items show their age here.
      </p>
    );
  }
  const max = Math.max(1, ...ages.map((a) => a.count));
  return (
    <>
      <div className="chart-legend">
        <span>
          <i className="chart-swatch context" aria-hidden="true" />
          Up to 30 days <b>{total - old}</b>
        </span>
        <span>
          <i className="chart-swatch focus" aria-hidden="true" />
          Older than 30 days <b>{old}</b>
        </span>
      </div>
      {/* A list cannot take role=img, so the chart is a div; the table below carries the rows. */}
      <div
        className="age-bars"
        role="img"
        aria-label={`${old} of ${total} unread items are older than 30 days.`}
        data-chart="age"
      >
        {ages.map((a, i) => (
          <div key={a.bucket} className="age-row" data-age={a.bucket} aria-hidden="true">
            <span className="age-label">{AGE_LABELS[a.bucket] ?? a.bucket}</span>
            <span className="age-track">
              <span
                className={`age-fill ${i >= 3 ? "focus" : "context"}`}
                style={{ inlineSize: `${(100 * a.count) / max}%` }}
              />
            </span>
            <span className="age-count">{a.count}</span>
          </div>
        ))}
      </div>
      <details className="chart-data">
        <summary>Show data</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Age</th>
              <th scope="col">Unread</th>
            </tr>
          </thead>
          <tbody>
            {ages.map((a) => (
              <tr key={a.bucket}>
                <th scope="row">{AGE_LABELS[a.bucket] ?? a.bucket}</th>
                <td>{a.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

export function InsightsView({ insights, loading, onCapture }: Props) {
  if (!insights) {
    return loading ? <p className="muted-copy">Loading insights…</p> : null;
  }
  const nothing =
    insights.weeks.every((w) => w.saved + w.read + w.skimmed === 0) &&
    insights.ages.every((a) => a.count === 0);
  return (
    <div className="insights-view">
      {nothing && (
        <div className="empty-state" data-empty="insights">
          <p>Insights fill in as you capture and finish items.</p>
          <button type="button" className="secondary small" onClick={onCapture}>
            Capture an item
          </button>
        </div>
      )}
      <div className="insights-grid">
        <figure className="chart-card" aria-labelledby="chart-flow-title">
          <figcaption id="chart-flow-title" className="eyebrow">
            Saved and finished, 12 weeks
          </figcaption>
          <p className="chart-question">Am I finishing what I save?</p>
          <WeeklyFlow weeks={insights.weeks} />
        </figure>
        <figure className="chart-card" aria-labelledby="chart-age-title">
          <figcaption id="chart-age-title" className="eyebrow">
            Age of unread
          </figcaption>
          <p className="chart-question">How old is what I have not read?</p>
          <UnreadAge ages={insights.ages} />
        </figure>
      </div>
    </div>
  );
}
