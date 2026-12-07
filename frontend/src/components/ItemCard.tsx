import type { Item } from "../mygo";
import { extractionLabel, hostLabel, readingTime, relativeTime, typeLabel } from "../format";

type Props = {
  item: Item;
  onOpen: (id: string) => void;
  onSelect: (id: string) => void;
  selected: boolean;
};

export function ItemCard({ item, onOpen, onSelect, selected }: Props) {
  return (
    <article
      className={`item-card${selected ? " selected" : ""}`}
      data-item-id={item.id}
      tabIndex={0}
      onClick={() => onSelect(item.id)}
      onDoubleClick={() => onOpen(item.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          onOpen(item.id);
        }
      }}
      aria-label={`${item.title}, ${typeLabel(item.type)}`}
    >
      <div className="card-top">
        <span className="type-label">{typeLabel(item.type)}</span>
        <span className="status-chip" data-state={item.extractionState}>
          {extractionLabel(item)}
        </span>
      </div>
      <h2 className="card-title">{item.title}</h2>
      <p className="card-sub">
        {item.author || hostLabel(item)}
        {item.author && <span className="dot"> · </span>}
        {item.author && hostLabel(item)}
      </p>
      <div className="card-foot">
        <span>{readingTime(item.readingMinutes)}</span>
        <span>{relativeTime(item.acquiredAt)}</span>
        <span className="card-state">{item.readingState}</span>
      </div>
      <button
        type="button"
        className="card-open"
        onClick={(event) => {
          event.stopPropagation();
          onOpen(item.id);
        }}
        aria-label={`Read ${item.title}`}
      >
        Read
      </button>
    </article>
  );
}
