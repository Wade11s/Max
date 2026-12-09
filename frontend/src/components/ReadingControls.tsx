import { useEffect, useRef, useState } from "react";
import type { Item } from "../mygo";
import { completionLabel, progressLabel, readingStateLabel } from "../format";

type Props = {
  item: Item;
  busy: boolean;
  onShortlist: (on: boolean) => void;
  onArchive: (archived: boolean) => void;
  onProgress: (bps: number) => void;
  onFinish: (kind: "read" | "skimmed") => void;
  onReopen: () => void;
};

const PROGRESS_STEPS = [2500, 5000, 7500];

// Buttons sit in groups that wrap as units, so a narrow panel never splits the
// progress steps across rows.
export function ReadingControls({
  item,
  busy,
  onShortlist,
  onArchive,
  onProgress,
  onFinish,
  onReopen,
}: Props) {
  const finished = item.readingState === "finished";
  const root = useRef<HTMLDivElement>(null);
  const [progressOpen, setProgressOpen] = useState(false);
  const progress = Math.round(item.progressBps / 100);
  // Finish and Reopen replace the pressed button. When that drops focus to the
  // body, move it to the button that took its place.
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) {
      return;
    }
    pressed.current = false;
    if (document.activeElement && document.activeElement !== document.body) {
      return;
    }
    const next = root.current?.querySelector<HTMLButtonElement>(
      finished ? "[data-action='reopen']" : "[data-action='finish-read']",
    );
    next?.focus();
  }, [finished]);
  return (
    <div className="reading-controls" aria-label="Reading actions" ref={root}>
      <div className="reading-state-line">
        <span className="state-label" data-state={item.readingState}>
          {readingStateLabel(item.readingState)}
        </span>
        {finished && item.completion && (
          <span className="completion-label">{completionLabel(item.completion)}</span>
        )}
        {!finished && <span className="progress-label">{progressLabel(item.progressBps)}</span>}
        {item.archived && <span className="archived-label">Archived</span>}
        {item.shortlisted && <span className="shortlist-label">Shortlist</span>}
      </div>
      <div className="control-row">
        <span className="control-group">
          <button
            type="button"
            className="secondary small"
            data-action="shortlist"
            aria-pressed={item.shortlisted}
            disabled={busy}
            onClick={() => onShortlist(!item.shortlisted)}
          >
            {item.shortlisted ? "Remove Shortlist" : "Shortlist"}
          </button>
          <button
            type="button"
            className="secondary small"
            data-action={item.archived ? "unarchive" : "archive"}
            disabled={busy}
            onClick={() => onArchive(!item.archived)}
          >
            {item.archived ? "Undo Archive" : "Archive"}
          </button>
        </span>
        {!finished && (
          <>
            <span className="progress-steps">
              <button
                type="button"
                className="ghost small"
                data-action="progress-menu"
                aria-haspopup="menu"
                aria-expanded={progressOpen}
                disabled={busy}
                onClick={() => setProgressOpen((value) => !value)}
              >
                Progress {progress}% ▾
              </button>
              {progressOpen && (
                <span className="progress-menu" role="menu" aria-label="Reading progress">
                  {PROGRESS_STEPS.map((bps) => (
                    <button
                      key={bps}
                      type="button"
                      role="menuitem"
                      className="ghost small"
                      data-action={`progress-${bps / 100}`}
                      disabled={busy}
                      onClick={() => {
                        onProgress(bps);
                        setProgressOpen(false);
                      }}
                    >
                      Set {bps / 100}%
                    </button>
                  ))}
                </span>
              )}
            </span>
            <span className="control-group finish-group">
              <button
                type="button"
                className="secondary small"
                data-action="finish-read"
                disabled={busy}
                onClick={() => {
                  pressed.current = true;
                  onFinish("read");
                }}
              >
                Finish read
              </button>
              <button
                type="button"
                className="secondary small"
                data-action="finish-skimmed"
                disabled={busy}
                onClick={() => {
                  pressed.current = true;
                  onFinish("skimmed");
                }}
              >
                Finish skimmed
              </button>
            </span>
          </>
        )}
        {finished && (
          <button
            type="button"
            className="secondary small"
            data-action="reopen"
            disabled={busy}
            onClick={() => {
              pressed.current = true;
              onReopen();
            }}
          >
            Reopen
          </button>
        )}
      </div>
    </div>
  );
}
