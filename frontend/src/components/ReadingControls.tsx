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
  return (
    <div className="reading-controls" aria-label="Reading actions">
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
              {PROGRESS_STEPS.map((bps) => (
                <button
                  key={bps}
                  type="button"
                  className="ghost small"
                  data-action={`progress-${bps / 100}`}
                  disabled={busy}
                  onClick={() => onProgress(bps)}
                >
                  {bps / 100}%
                </button>
              ))}
            </span>
            <span className="control-group finish-group">
              <button
                type="button"
                className="secondary small"
                data-action="finish-read"
                disabled={busy}
                onClick={() => onFinish("read")}
              >
                Finish read
              </button>
              <button
                type="button"
                className="secondary small"
                data-action="finish-skimmed"
                disabled={busy}
                onClick={() => onFinish("skimmed")}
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
            onClick={onReopen}
          >
            Reopen
          </button>
        )}
      </div>
    </div>
  );
}
