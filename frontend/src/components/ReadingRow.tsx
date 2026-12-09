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
        onClick={() => onSelect(item.id)}
        onDoubleClick={() => onOpen(item.id)}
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
          <h2 className="row-title">
            <button
              type="button"
              className="row-select"
              data-action="select-item"
              onClick={(event) => {
                event.stopPropagation();
                onSelect(item.id);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  onOpen(item.id);
                }
              }}
            >
              {item.title}
            </button>
          </h2>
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
