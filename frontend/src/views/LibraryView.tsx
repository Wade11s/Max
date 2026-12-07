import type { Item } from "../mygo";
import { CONTENT_TYPES } from "../format";
import { ItemCard } from "../components/ItemCard";

type Props = {
  items: Item[];
  hasMore: boolean;
  loading: boolean;
  contentType: string;
  readingState: string;
  onType: (value: string) => void;
  onState: (value: string) => void;
  onLoadMore: () => void;
  onOpen: (id: string) => void;
  onSelect: (id: string) => void;
  selectedId: string | null;
  onCapture: () => void;
};

const STATE_FILTERS = [
  { value: "", label: "All states" },
  { value: "unread", label: "Unread" },
  { value: "reading", label: "Reading" },
  { value: "finished", label: "Finished" },
];

export function LibraryView({
  items,
  hasMore,
  loading,
  contentType,
  readingState,
  onType,
  onState,
  onLoadMore,
  onOpen,
  onSelect,
  selectedId,
  onCapture,
}: Props) {
  const filtered = Boolean(contentType || readingState);
  return (
    <div className="library-wrap">
      <div className="filter-bar" role="toolbar" aria-label="Library filters">
        <div className="segmented" role="group" aria-label="Content type">
          {CONTENT_TYPES.map((choice) => (
            <button
              key={choice.value}
              type="button"
              className={contentType === choice.value ? "segment active" : "segment"}
              aria-pressed={contentType === choice.value}
              onClick={() => onType(choice.value)}
            >
              {choice.label === "Auto" ? "All types" : choice.label}
            </button>
          ))}
        </div>
        <label className="state-filter">
          <span className="visually-hidden">Reading state</span>
          <select value={readingState} onChange={(event) => onState(event.target.value)}>
            {STATE_FILTERS.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!loading && items.length === 0 ? (
        <div className="empty-state">
          <p className="eyebrow">Library</p>
          <h2>{filtered ? "No items match these filters" : "Nothing in the Library yet"}</h2>
          <p>
            {filtered
              ? "Clear a filter or capture something new. Every item has one canonical record."
              : "Capture a URL or a local PDF. Every item keeps one canonical record across Inbox, Library, and Reader."}
          </p>
          <button type="button" className="primary" onClick={onCapture}>
            {filtered ? "Capture an item" : "Capture your first item"}
          </button>
        </div>
      ) : (
        <>
          <div className="card-grid">
            {items.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                onOpen={onOpen}
                onSelect={onSelect}
                selected={selectedId === item.id}
              />
            ))}
          </div>
          {hasMore && (
            <button type="button" className="secondary more-button" onClick={onLoadMore} disabled={loading}>
              {loading ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
