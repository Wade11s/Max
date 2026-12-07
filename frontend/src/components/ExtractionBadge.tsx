import type { Item } from "../mygo";
import { extractionLabel } from "../format";

export function ExtractionBadge({ item }: { item: Item }) {
  return (
    <span
      className="status-chip"
      data-state={item.extractionState}
      title={item.failureMessage ?? extractionLabel(item)}
    >
      {extractionLabel(item)}
    </span>
  );
}
