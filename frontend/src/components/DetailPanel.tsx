import type { ReactNode } from "react";
import type { Assignment, Item, Tag } from "../mygo";
import { hostLabel, readingTime, relativeTime, typeLabel } from "../format";
import { ExtractionBadge } from "./ExtractionBadge";
import { ReadingControls } from "./ReadingControls";
import { TagChips } from "./TagChips";

type Props = {
  item: Item | null;
  tags: Tag[];
  assignments: Assignment[];
  busy: boolean;
  onOpen: (id: string) => void;
  onRetry: (id: string) => void;
  retrying: boolean;
  onShortlist: (on: boolean) => void;
  onArchive: (archived: boolean) => void;
  onProgress: (bps: number) => void;
  onFinish: (kind: "read" | "skimmed") => void;
  onReopen: () => void;
  onAssignTag: (tagID: string) => void;
  onRemoveTag: (assignmentID: string) => void;
  onManageTags: () => void;
  agentPanel?: ReactNode;
};

export function DetailPanel({
  item,
  tags,
  assignments,
  busy,
  onOpen,
  onRetry,
  retrying,
  onShortlist,
  onArchive,
  onProgress,
  onFinish,
  onReopen,
  onAssignTag,
  onRemoveTag,
  onManageTags,
  agentPanel,
}: Props) {
  if (!item) {
    return (
      <aside className="detail-panel" aria-label="Item details">
        <p className="eyebrow">Details</p>
        <h2 className="panel-title">Nothing selected</h2>
        <p className="panel-copy">
          Select a capture to inspect its extraction state. Double-click a row or press Read
          to open it.
        </p>
        <div className="panel-note">
          <p className="eyebrow">Local by default</p>
          <p className="panel-copy">
            Original files and normalized text stay in your reader data directory. Captured
            pages are fetched once and never uploaded.
          </p>
        </div>
        <div className="shortcut-list">
          <span>
            <kbd>⌘N</kbd> Capture
          </span>
          <span>
            <kbd>Esc</kbd> Close dialog
          </span>
        </div>
      </aside>
    );
  }
  return (
    <aside className="detail-panel" aria-label="Item details">
      <p className="eyebrow">Details</p>
      <div className="detail-type">
        <span className="type-label">{typeLabel(item.type)}</span>
        <span className="state-label">{item.readingState}</span>
      </div>
      <h2 className="panel-title">{item.title}</h2>
      <p className="panel-copy">
        {item.author && <span>{item.author}</span>}
        {item.author && <span className="dot"> · </span>}
        <span>{hostLabel(item)}</span>
      </p>

      <ReadingControls
        item={item}
        busy={busy}
        onShortlist={onShortlist}
        onArchive={onArchive}
        onProgress={onProgress}
        onFinish={onFinish}
        onReopen={onReopen}
      />

      <dl className="detail-list">
        <div>
          <dt>Captured</dt>
          <dd>{relativeTime(item.acquiredAt)}</dd>
        </div>
        <div>
          <dt>Reading time</dt>
          <dd>{readingTime(item.readingMinutes)}</dd>
        </div>
        <div>
          <dt>Version</dt>
          <dd>{item.versionOrdinal || "None"}</dd>
        </div>
        <div>
          <dt>Extraction</dt>
          <dd>
            <ExtractionBadge item={item} />
          </dd>
        </div>
      </dl>

      {item.extractionState === "failed" && (
        <div className="extraction-failure" role="status">
          <p className="failure-title">{item.failureCode || "extraction_failed"}</p>
          <p className="panel-copy">{item.failureMessage || "Extraction did not finish."}</p>
          {item.canRetry && (
            <button
              type="button"
              className="secondary"
              onClick={() => onRetry(item.id)}
              disabled={retrying}
            >
              {retrying ? "Retrying…" : "Retry extraction"}
            </button>
          )}
        </div>
      )}

      {item.extractionState === "pending" && (
        <p className="panel-copy pending-copy" role="status">
          Extracting the article body. Reader stays empty until extraction succeeds.
        </p>
      )}

      <div className="detail-url" title={item.canonicalUrl}>
        {item.canonicalUrl}
      </div>

      <section className="detail-tags">
        <div className="panel-heading compact">
          <p className="eyebrow">Tags</p>
          <button type="button" className="ghost small" onClick={onManageTags}>
            Manage
          </button>
        </div>
        <TagChips
          tags={tags}
          assignments={assignments}
          busy={busy}
          onAssign={onAssignTag}
          onRemove={onRemoveTag}
        />
      </section>

      {agentPanel}

      <button
        type="button"
        className="primary wide"
        onClick={() => onOpen(item.id)}
        disabled={!item.readable}
      >
        {item.readable ? "Open in Reader" : "Reader unavailable"}
      </button>
    </aside>
  );
}
