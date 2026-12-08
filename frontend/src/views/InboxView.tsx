import type { Item } from "../mygo";
import { ReadingRow } from "../components/ReadingRow";

type Props = {
  items: Item[];
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
  onOpen: (id: string) => void;
  onSelect: (id: string) => void;
  selectedId: string | null;
  onCapture: () => void;
};

export function InboxView({
  items,
  hasMore,
  loading,
  onLoadMore,
  onOpen,
  onSelect,
  selectedId,
  onCapture,
}: Props) {
  if (!loading && items.length === 0) {
    return (
      <div className="empty-state">
        <p className="eyebrow">Inbox</p>
        <h2>Nothing waiting here yet</h2>
        <p>
          Capture a URL or a local PDF. New items stay in Inbox until a reading
          decision moves them on.
        </p>
        <button type="button" className="primary" onClick={onCapture}>
          Capture your first item
        </button>
      </div>
    );
  }
  return (
    <div className="list-wrap">
      <ul className="reading-list">
        {items.map((item) => (
          <ReadingRow
            key={item.id}
            item={item}
            onOpen={onOpen}
            onSelect={onSelect}
            selected={selectedId === item.id}
          />
        ))}
      </ul>
      {hasMore && (
        <button type="button" className="secondary more-button" onClick={onLoadMore} disabled={loading} aria-busy={loading}>
          {loading ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}
