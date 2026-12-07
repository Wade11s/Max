import type { Item } from "../mygo";
import { extractionLabel, hostLabel, readingTime, typeLabel } from "../format";

type Props = {
  item: Item;
  onOpen: (id: string) => void;
  onSelect: (id: string) => void;
  selected: boolean;
};

export function ReadingRow({ item, onOpen, onSelect, selected }: Props) {
  return (
    <li>
      <div
        className={`reading-row${selected ? " selected" : ""}`}
        data-item-id={item.id}
        role="button"
        tabIndex={0}
        aria-label={`${item.title}, ${typeLabel(item.type)}`}
        onClick={() => onSelect(item.id)}
        onDoubleClick={() => onOpen(item.id)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            onOpen(item.id);
          }
        }}
      >
        <div className="row-state" aria-hidden="true" data-state={item.readingState} />
        <div className="row-body">
          <div className="row-meta">
            <span className="type-label">{typeLabel(item.type)}</span>
            <span>{hostLabel(item)}</span>
            <span>{readingTime(item.readingMinutes)}</span>
            {item.extractionState !== "succeeded" && (
              <span className="status-chip" data-state={item.extractionState}>
                {extractionLabel(item)}
              </span>
            )}
          </div>
          <h2 className="row-title">{item.title}</h2>
          <p className="row-sub">
            {item.author && <span>{item.author}</span>}
            <span>{item.readingState === "unread" ? "Captured" : "Opened"}</span>
          </p>
        </div>
        <button
          type="button"
          className="row-open"
          onClick={(event) => {
            event.stopPropagation();
            onOpen(item.id);
          }}
          aria-label={`Read ${item.title}`}
        >
          Read
        </button>
      </div>
    </li>
  );
}
