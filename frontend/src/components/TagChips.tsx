import type { Assignment, Tag } from "../mygo";

type Props = {
  tags: Tag[];
  assignments: Assignment[];
  busy?: boolean;
  onAssign: (tagId: string) => void;
  onRemove: (assignmentId: string) => void;
};

export function TagChips({ tags, assignments, busy, onAssign, onRemove }: Props) {
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  const assigned = new Set(assignments.map((assignment) => assignment.tagId));
  const available = tags.filter((tag) => !assigned.has(tag.id));
  return (
    <div className="tag-chips" aria-label="Tags">
      {assignments.map((assignment) => {
        const tag = byId.get(assignment.tagId);
        // Never show an internal Tag id. A refresh brings the Tag, and until it
        // arrives the chip keeps a neutral label.
        const name = tag?.name;
        return (
          <span className="tag-chip" key={assignment.id} data-tag-id={assignment.tagId}>
            <span data-tag-resolved={name ? "true" : "false"}>{name ?? "Tag"}</span>
            {assignment.origin === "agent" && (
              <span className="agent-mark" title="Agent tag" aria-label="Agent tag">
                ✦
              </span>
            )}
            <button
              type="button"
              className="tag-remove"
              aria-label={name ? `Remove tag ${name}` : "Remove tag"}
              disabled={busy}
              onClick={() => onRemove(assignment.id)}
            >
              ×
            </button>
          </span>
        );
      })}
      {available.length > 0 && (
        <select
          className="tag-select"
          aria-label="Add tag"
          value=""
          disabled={busy}
          onChange={(event) => {
            if (event.target.value) {
              onAssign(event.target.value);
              event.target.value = "";
            }
          }}
        >
          <option value="">Add tag…</option>
          {available.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
      )}
      {tags.length === 0 && <span className="muted-copy">No tags yet</span>}
    </div>
  );
}
