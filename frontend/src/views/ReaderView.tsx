import type { ReaderPage } from "../mygo";
import { hostLabel, readingTime, relativeTime, typeLabel } from "../format";

type Props = {
  reader: ReaderPage | null;
  loading: boolean;
  onBack: () => void;
  onRetry: (id: string) => void;
  onLoadMore: () => void;
  retrying: boolean;
};

export function ReaderView({ reader, loading, onBack, onRetry, onLoadMore, retrying }: Props) {
  if (!reader) {
    return (
      <div className="empty-state">
        <p className="eyebrow">Reader</p>
        <h2>{loading ? "Opening…" : "No item open"}</h2>
        <p>Choose a capture from Inbox or Library to read its normalized text.</p>
      </div>
    );
  }
  const item = reader.item;
  return (
    <article className="reader-view">
      <button type="button" className="ghost back-button" onClick={onBack}>
        ← Back
      </button>
      <header className="reader-head">
        <div className="reader-meta">
          <span className="type-label">{typeLabel(item.type)}</span>
          <span>{hostLabel(item)}</span>
          <span>{relativeTime(item.acquiredAt)}</span>
          <span>{readingTime(item.readingMinutes)}</span>
          <span>Version {item.versionOrdinal || "none"}</span>
        </div>
        <h1>{item.title}</h1>
        {item.author && <p className="reader-byline">{item.author}</p>}
      </header>

      {item.extractionState === "pending" && (
        <div className="reader-status" role="status">
          <span className="spinner" aria-hidden="true" />
          <div>
            <h2>Extracting this item</h2>
            <p>The Reader fills in when the normalized text is ready. You can leave this view.</p>
          </div>
        </div>
      )}

      {item.extractionState === "failed" && (
        <div className="reader-status failure" role="status">
          <div>
            <h2>Extraction failed</h2>
            <p className="failure-code">{item.failureCode || "extraction_failed"}</p>
            <p>{item.failureMessage || "The source did not produce readable text."}</p>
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
        </div>
      )}

      {item.extractionState === "succeeded" && !item.readable && (
        <div className="reader-status failure" role="status">
          <div>
            <h2>No readable version</h2>
            <p>The latest extraction attempt did not produce a readable body.</p>
            {item.canRetry && (
              <button type="button" className="secondary" onClick={() => onRetry(item.id)}>
                Retry extraction
              </button>
            )}
          </div>
        </div>
      )}

      {item.readable && (
        <div className="reading-column">
          {reader.blocks.map((block, index) => {
            const previous = reader.blocks[index - 1];
            const showPage = Boolean(block.page && block.page !== previous?.page);
            return (
              <div key={block.id}>
                {showPage && (
                  <p className="page-marker" aria-label={`Page ${block.page}`}>
                    Page {block.page}
                  </p>
                )}
                <p>{block.text}</p>
              </div>
            );
          })}
          {reader.hasMore && (
            <button type="button" className="secondary more-button" onClick={onLoadMore} disabled={loading}>
              {loading ? "Loading…" : "Load more of this item"}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
