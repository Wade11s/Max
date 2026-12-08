import { useState } from "react";
import type { Item, SavedView, Tag } from "../mygo";
import { CONTENT_TYPES } from "../format";
import { ItemCard } from "../components/ItemCard";

type Props = {
  items: Item[];
  hasMore: boolean;
  loading: boolean;
  contentType: string;
  readingState: string;
  tagID: string;
  sort: string;
  tags: Tag[];
  savedViews: SavedView[];
  busy: boolean;
  onType: (value: string) => void;
  onState: (value: string) => void;
  onTag: (value: string) => void;
  onSort: (value: string) => void;
  onLoadMore: () => void;
  onOpen: (id: string) => void;
  onSelect: (id: string) => void;
  selectedId: string | null;
  onCapture: () => void;
  onSaveView: (name: string) => void;
  onApplyView: (view: SavedView) => void;
  onPinView: (view: SavedView, pinned: boolean) => void;
  onDeleteView: (view: SavedView) => void;
  onManageTags: () => void;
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
  tagID,
  sort,
  tags,
  savedViews,
  busy,
  onType,
  onState,
  onTag,
  onSort,
  onLoadMore,
  onOpen,
  onSelect,
  selectedId,
  onCapture,
  onSaveView,
  onApplyView,
  onPinView,
  onDeleteView,
  onManageTags,
}: Props) {
  const [viewName, setViewName] = useState("");
  const filtered = Boolean(contentType || readingState || tagID);
  const pinnedTags = tags.filter((tag) => tag.pinned);
  return (
    <div className="library-wrap">
      <div className="saved-views" aria-label="Saved views">
        {savedViews.map((view) => (
          <span className="saved-view" key={view.id} data-view-id={view.id}>
            <button
              type="button"
              className="saved-view-name"
              onClick={() => onApplyView(view)}
              title={`Apply ${view.name}`}
            >
              {view.name}
            </button>
            <button
              type="button"
              className={view.pinned ? "pin-button active" : "pin-button"}
              aria-label={view.pinned ? `Unpin ${view.name}` : `Pin ${view.name}`}
              aria-pressed={view.pinned}
              disabled={busy}
              onClick={() => onPinView(view, !view.pinned)}
            >
              {view.pinned ? "★" : "☆"}
            </button>
            <button
              type="button"
              className="tag-remove"
              aria-label={`Delete saved view ${view.name}`}
              disabled={busy}
              onClick={() => onDeleteView(view)}
            >
              ×
            </button>
          </span>
        ))}
        <form
          className="save-view-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (viewName.trim()) {
              onSaveView(viewName.trim());
              setViewName("");
            }
          }}
        >
          <input
            aria-label="Saved view name"
            placeholder="Save current filters"
            value={viewName}
            maxLength={60}
            onChange={(event) => setViewName(event.target.value)}
          />
          <button type="submit" className="secondary small" disabled={busy || !viewName.trim()}>
            Save view
          </button>
        </form>
        <button type="button" className="ghost small" data-action="manage-tags" onClick={onManageTags}>
          Manage tags
        </button>
      </div>

      {pinnedTags.length > 0 && (
        <div className="pinned-tags" aria-label="Pinned tags">
          <span className="eyebrow">Pinned tags</span>
          {pinnedTags.map((tag) => (
            <button
              key={tag.id}
              type="button"
              className={tagID === tag.id ? "tag-chip active" : "tag-chip"}
              aria-pressed={tagID === tag.id}
              onClick={() => onTag(tagID === tag.id ? "" : tag.id)}
            >
              {tag.name}
            </button>
          ))}
        </div>
      )}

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
        <label className="state-filter">
          <span className="visually-hidden">Tag</span>
          <select value={tagID} onChange={(event) => onTag(event.target.value)}>
            <option value="">All tags</option>
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
        </label>
        <label className="state-filter">
          <span className="visually-hidden">Sort</span>
          <select value={sort || "newest"} onChange={(event) => onSort(event.target.value)}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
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
            <button type="button" className="secondary more-button" onClick={onLoadMore} disabled={loading} aria-busy={loading}>
              {loading ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
