import type { ReactNode } from "react";
import { useState } from "react";
import type { AgentCitation, Assignment, Item, Relation, Tag } from "../mygo";
import { hostLabel, readingTime, relativeTime, typeLabel } from "../format";
import { ExtractionBadge } from "./ExtractionBadge";
import { ReadingControls } from "./ReadingControls";
import { TagChips } from "./TagChips";

const RELATION_ROWS = 4;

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
  onOpenAgent: () => void;
  relations: Relation[];
  onOpenRelation: (id: string) => void;
  onPinRelation: (id: string) => void;
  onDismissRelation: (id: string) => void;
  onOpenRelationCitation: (contentID: string, citation: AgentCitation) => void;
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
  onOpenAgent,
  relations,
  onOpenRelation,
  onPinRelation,
  onDismissRelation,
  onOpenRelationCitation,
  agentPanel,
}: Props) {
  const [showAllRelations, setShowAllRelations] = useState(false);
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
  // Keep Related compact. Anything past the fourth row stays reachable through
  // an explicit control, so a pinned relation never drops out of the panel.
  const visibleRelations = showAllRelations ? relations : relations.slice(0, RELATION_ROWS);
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

      <button
        type="button"
        className="secondary agent-entry"
        data-action="open-agent"
        disabled={busy}
        onClick={onOpenAgent}
      >
        Ask Agent
      </button>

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
              aria-busy={retrying}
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

      <section className="detail-relations" aria-label="Related reading">
        <div className="panel-heading compact">
          <p className="eyebrow">Related</p>
          <span className="origin-label" data-detail-relation-count={relations.length}>
            {relations.filter((relation) => relation.status === "pinned").length} pinned ·{" "}
            {relations.filter((relation) => relation.status === "suggested").length} suggested
          </span>
        </div>
        {relations.length === 0 ? (
          <p className="muted-copy" data-empty-relations="true">
            No connections to prior reading yet. Run Find connections in the Agent panel, or
            select text in Reader to add one.
          </p>
        ) : (
          <ul className="relation-list">
            {visibleRelations.map((relation) => {
              const targetID = relation.fromId === item.id ? relation.toId : relation.fromId;
              const targetTitle = relation.fromId === item.id ? relation.toTitle : relation.fromTitle;
              const quotes =
                relation.fromId === item.id
                  ? [
                      ...relation.fromQuotes.map((citation) => ({ citation, contentID: relation.fromContentId ?? item.id })),
                      ...relation.toQuotes.map((citation) => ({ citation, contentID: relation.toContentId ?? targetID })),
                    ]
                  : [
                      ...relation.fromQuotes.map((citation) => ({ citation, contentID: relation.fromContentId ?? targetID })),
                      ...relation.toQuotes.map((citation) => ({ citation, contentID: relation.toContentId ?? item.id })),
                    ];
              const firstQuote = quotes[0];
              return (
                <li key={relation.id} data-detail-relation-id={relation.id} data-relation-status={relation.status}>
                  <div className="relation-head">
                    <span className="relation-type">{relation.type}</span>
                    <button
                      type="button"
                      className="relation-target"
                      data-action="open-relation-target"
                      data-target-id={targetID}
                      onClick={() => onOpenRelation(targetID)}
                    >
                      {targetTitle}
                    </button>
                    <span className="status-chip">{relation.status === "pinned" ? "Pinned" : "Suggested"}</span>
                  </div>
                  <p>{relation.rationale}</p>
                  {firstQuote && (
                    <button
                      type="button"
                      className="citation"
                      data-action="detail-relation-citation"
                      data-citation-content={firstQuote.contentID}
                      data-citation-quote={firstQuote.citation.quote}
                      onClick={() => onOpenRelationCitation(firstQuote.contentID, firstQuote.citation)}
                    >
                      “{firstQuote.citation.quote}”
                    </button>
                  )}
                  {relation.status === "suggested" && (
                    <div className="relation-actions">
                      <button
                        type="button"
                        className="secondary small"
                        data-action="detail-relation-pin"
                        onClick={() => onPinRelation(relation.id)}
                      >
                        Pin
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        data-action="detail-relation-dismiss"
                        onClick={() => onDismissRelation(relation.id)}
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {relations.length > RELATION_ROWS && (
          <button
            type="button"
            className="ghost small"
            data-action="detail-relations-more"
            aria-expanded={showAllRelations}
            onClick={() => setShowAllRelations((current) => !current)}
          >
            {showAllRelations
              ? "Show fewer connections"
              : `View all ${relations.length} connections`}
          </button>
        )}
      </section>

      {agentPanel}

      <button
        type="button"
        className="secondary wide"
        onClick={() => onOpen(item.id)}
        disabled={!item.readable}
      >
        {item.readable ? "Open in Reader" : "Reader unavailable"}
      </button>
    </aside>
  );
}
