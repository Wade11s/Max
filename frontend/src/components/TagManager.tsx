import { useRestoreFocus } from "./useRestoreFocus";
import { useEffect, useRef, useState } from "react";
import type { Tag, TagDeleteProposal, TagMerge } from "../mygo";

type Props = {
  tags: Tag[];
  merges: TagMerge[];
  proposals: TagDeleteProposal[];
  busy: boolean;
  onClose: () => void;
  onCreate: (name: string) => void;
  onRename: (tag: Tag, name: string) => void;
  onPin: (tag: Tag, pinned: boolean) => void;
  onMerge: (source: Tag, target: Tag) => void;
  onUndo: (merge: TagMerge) => void;
  onDelete: (tag: Tag) => void;
  onConfirmProposal: (proposal: TagDeleteProposal) => void;
};

export function TagManager({
  tags,
  merges,
  proposals,
  busy,
  onClose,
  onCreate,
  onRename,
  onPin,
  onMerge,
  onUndo,
  onDelete,
  onConfirmProposal,
}: Props) {
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<Record<string, string>>({});
  const [mergeSource, setMergeSource] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [confirmDelete, setConfirmDelete] = useState("");
  useRestoreFocus();
  const firstInput = useRef<HTMLInputElement | null>(null);
  const dialog = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) {
      node.showModal();
    }
    firstInput.current?.focus();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="tag-manager"
      aria-label="Manage tags"
      data-testid="tag-manager"
      onCancel={(event) => {
        // Keep the existing explicit close path: MyGo's automation socket must
        // observe React state changing, and focus is restored on unmount.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) {
          onClose();
        }
      }}
    >
      <header className="dialog-head">
        <div>
          <p className="eyebrow">Organize</p>
          <h2>Tags</h2>
        </div>
        <button type="button" className="ghost" onClick={onClose}>
          Close
        </button>
      </header>

      <form
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (newName.trim()) {
            onCreate(newName);
            setNewName("");
          }
        }}
      >
        <input
          ref={firstInput}
          aria-label="New tag name"
          placeholder="New tag"
          value={newName}
          maxLength={64}
          onChange={(event) => setNewName(event.target.value)}
        />
        <button type="submit" className="primary small" disabled={busy || !newName.trim()}>
          Create tag
        </button>
      </form>

      <ul className="tag-manager-list">
        {tags.map((tag) => (
          <li key={tag.id} data-tag-id={tag.id}>
            <div className="tag-manager-row">
              <button
                type="button"
                className={tag.pinned ? "pin-button active" : "pin-button"}
                aria-pressed={tag.pinned}
                aria-label={tag.pinned ? `Unpin ${tag.name}` : `Pin ${tag.name}`}
                disabled={busy}
                onClick={() => onPin(tag, !tag.pinned)}
              >
                {tag.pinned ? "★" : "☆"}
              </button>
              <input
                className="tag-name-input"
                aria-label={`Rename ${tag.name}`}
                value={renaming[tag.id] ?? tag.name}
                onChange={(event) =>
                  setRenaming((current) => ({ ...current, [tag.id]: event.target.value }))
                }
              />
              <span className="origin-label">{tag.origin}</span>
              <button
                type="button"
                className="secondary small"
                disabled={busy || (renaming[tag.id] ?? tag.name).trim() === tag.name}
                onClick={() => onRename(tag, renaming[tag.id] ?? tag.name)}
              >
                Rename
              </button>
              {confirmDelete === tag.id ? (
                <>
                  <button
                    type="button"
                    className="danger small"
                    disabled={busy}
                    onClick={() => {
                      onDelete(tag);
                      setConfirmDelete("");
                    }}
                  >
                    Confirm delete
                  </button>
                  <button type="button" className="ghost small" onClick={() => setConfirmDelete("")}>
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ghost small"
                  disabled={busy}
                  onClick={() => setConfirmDelete(tag.id)}
                >
                  Delete
                </button>
              )}
            </div>
          </li>
        ))}
        {tags.length === 0 && <li className="muted-copy">Create the first tag to organize reading.</li>}
      </ul>

      <div className="merge-form">
        <p className="eyebrow">Merge tags</p>
        <div className="merge-row">
          <select
            aria-label="Merge source"
            value={mergeSource}
            onChange={(event) => setMergeSource(event.target.value)}
          >
            <option value="">Source tag</option>
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
          <span aria-hidden="true">into</span>
          <select
            aria-label="Merge target"
            value={mergeTarget}
            onChange={(event) => setMergeTarget(event.target.value)}
          >
            <option value="">Target tag</option>
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="secondary small"
            disabled={busy || !mergeSource || !mergeTarget || mergeSource === mergeTarget}
            onClick={() => {
              const source = tags.find((tag) => tag.id === mergeSource);
              const target = tags.find((tag) => tag.id === mergeTarget);
              if (source && target) {
                onMerge(source, target);
                setMergeSource("");
                setMergeTarget("");
              }
            }}
          >
            Merge
          </button>
        </div>
      </div>

      <div className="merge-history">
        <p className="eyebrow">Merge history</p>
        {merges.length === 0 && <p className="muted-copy">No merges yet.</p>}
        <ul>
          {merges.map((merge) => (
            <li key={merge.id} data-merge-id={merge.id}>
              <span>
                {merge.sourceName} → {merge.targetName} · moved {merge.moved}, duplicate{" "}
                {merge.duplicate} · <span className="origin-label" data-merge-origin={merge.origin}>{merge.origin}</span>
              </span>
              {merge.undoneAt ? (
                <span className="origin-label">Undone</span>
              ) : merge.supersededAt ? (
                <span className="origin-label">Superseded</span>
              ) : (
                <button
                  type="button"
                  className="secondary small"
                  data-action="undo-merge"
                  disabled={busy}
                  onClick={() => onUndo(merge)}
                >
                  Undo
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="delete-proposals" aria-label="Agent delete proposals">
        <p className="eyebrow">Agent delete proposals</p>
        {proposals.length === 0 ? (
          <p className="muted-copy">No Agent deletion requests are waiting.</p>
        ) : (
          <ul>
            {proposals.map((proposal) => (
              <li key={proposal.id} data-proposal-id={proposal.id}>
                <div>
                  <strong>{proposal.tagName}</strong>
                  <p className="muted-copy">{proposal.reason || "An Agent proposes deleting this tag."}</p>
                  <span className="origin-label">Needs your confirmation · Agent</span>
                </div>
                <button
                  type="button"
                  className="danger small"
                  data-action="confirm-tag-delete"
                  disabled={busy}
                  onClick={() => onConfirmProposal(proposal)}
                >
                  Confirm delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </dialog>
  );
}
