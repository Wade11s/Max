import { useEffect, useState } from "react";
import type { Note, NoteEditResult, NoteRevision } from "../mygo";
import { errorMessage, noteExcerpt, relativeTime } from "../format";

type Props = {
  notes: Note[];
  busy: boolean;
  onCreate: (title: string, markdown: string) => Promise<void>;
  onUpdate: (note: Note, title: string, markdown: string) => Promise<NoteEditResult>;
  onRevisions: (noteID: string) => Promise<NoteRevision[]>;
  onOpenSource: (contentID: string, blockID?: string) => void;
  emptyMessage?: string;
};

function initialMarkdown(note: Note | null): string {
  return note?.markdown ?? "";
}

export function NotesPanel({
  notes,
  busy,
  onCreate,
  onUpdate,
  onRevisions,
  onOpenSource,
  emptyMessage = "No notes on this item yet. Select text or write one below.",
}: Props) {
  const [selectedID, setSelectedID] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftMarkdown, setDraftMarkdown] = useState("");
  const [conflict, setConflict] = useState<NoteEditResult["conflict"] | null>(null);
  const [revisions, setRevisions] = useState<NoteRevision[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  const selected = notes.find((note) => note.id === selectedID) ?? null;

  useEffect(() => {
    if (!selected) {
      return;
    }
    setDraftTitle(selected.title);
    setDraftMarkdown(selected.markdown);
    setConflict(null);
    setRevisions([]);
  }, [selected?.id, selected?.revision]);

  const select = (note: Note) => {
    setSelectedID(note.id);
    setDraftTitle(note.title);
    setDraftMarkdown(initialMarkdown(note));
    setConflict(null);
    setRevisions([]);
    setError("");
  };

  const save = async () => {
    if (!selected) {
      return;
    }
    setWorking(true);
    setError("");
    try {
      const result = await onUpdate(selected, draftTitle, draftMarkdown);
      if (result.conflict) {
        setConflict(result.conflict);
      } else if (result.note) {
        setConflict(null);
        setDraftTitle(result.note.title);
        setDraftMarkdown(result.note.markdown);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWorking(false);
    }
  };

  const loadRevisions = async () => {
    if (!selected) {
      return;
    }
    setWorking(true);
    setError("");
    try {
      setRevisions(await onRevisions(selected.id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWorking(false);
    }
  };

  return (
    <section className="notes-panel" aria-label="Notes">
      <div className="panel-heading">
        <p className="eyebrow">Notes</p>
        <h2>Reading notes</h2>
      </div>
      <ul className="note-list">
        {notes.map((note) => (
          <li key={note.id}>
            <button
              type="button"
              className={selected?.id === note.id ? "note-item active" : "note-item"}
              data-note-id={note.id}
              onClick={() => select(note)}
            >
              <span className="note-title">{note.title}</span>
              <span className="note-meta">
                rev {note.revision} · {relativeTime(note.updatedAt)}
              </span>
              <span className="note-excerpt">{noteExcerpt(note.markdown)}</span>
              {note.sources.length > 0 && (
                <span className="note-source-count">
                  {note.sources.length} {note.sources.length === 1 ? "source" : "sources"}
                </span>
              )}
            </button>
          </li>
        ))}
        {notes.length === 0 && <li className="muted-copy">{emptyMessage}</li>}
      </ul>

      {selected ? (
        <div className="note-editor">
          <input
            aria-label="Note title"
            className="note-title-input"
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
          />
          <textarea
            aria-label="Note markdown"
            className="note-markdown"
            rows={7}
            value={draftMarkdown}
            onChange={(event) => setDraftMarkdown(event.target.value)}
          />
          <div className="control-row">
            <button
              type="button"
              className="primary small"
              disabled={busy || working}
              onClick={save}
            >
              Save revision
            </button>
            <button
              type="button"
              className="secondary small"
              disabled={busy || working}
              onClick={loadRevisions}
            >
              Revisions
            </button>
          </div>
          <div className="note-sources" aria-label="Note sources">
            {selected.sources.length > 0 ? (
              <ul>
                {selected.sources.map((source) => (
                  <li key={source.resource} data-source-kind={source.kind}>
                    <button
                      type="button"
                      className="ghost small"
                      data-action={source.kind === "content" ? "open-source-item" : "open-source-passage"}
                      onClick={() =>
                        onOpenSource(source.contentId ?? "", source.kind === "content" ? undefined : source.blockId)
                      }
                    >
                      {source.kind === "content" ? "Open item" : `Open ${source.kind}`}
                    </button>
                    {source.quote && <blockquote>{source.quote}</blockquote>}
                  </li>
                ))}
              </ul>
            ) : (
              selected.contentId && (
                <button
                  type="button"
                  className="ghost small"
                  data-action="open-source-item"
                  onClick={() => onOpenSource(selected.contentId ?? "")}
                >
                  Open item
                </button>
              )
            )}
          </div>
          {conflict && (
            <div className="note-conflict" role="alert">
              <p>
                This note changed to revision {conflict.current}. Your draft is based on revision{" "}
                {conflict.expected}.
              </p>
              <pre>{conflict.currentMarkdown}</pre>
              <div className="control-row">
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => {
                    setDraftTitle(conflict.currentTitle);
                    setDraftMarkdown(conflict.currentMarkdown);
                    setConflict(null);
                  }}
                >
                  Use current text
                </button>
                <button
                  type="button"
                  className="secondary small"
                  onClick={async () => {
                    const latest = { ...selected, revision: conflict.current } as Note;
                    const result = await onUpdate(latest, draftTitle, draftMarkdown);
                    if (result.note) {
                      setConflict(null);
                    }
                  }}
                >
                  Keep my draft as a new revision
                </button>
              </div>
            </div>
          )}
          {revisions.length > 0 && (
            <ol className="revision-list">
              {revisions.map((revision) => (
                <li key={revision.revision}>
                  <span>
                    rev {revision.revision} · {relativeTime(revision.createdAt)} · {revision.origin}
                  </span>
                  <p>{noteExcerpt(revision.markdown, 160)}</p>
                </li>
              ))}
            </ol>
          )}
          {error && <p className="inline-error">{error}</p>}
        </div>
      ) : (
        <form
          className="note-editor"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!draftTitle.trim() && !draftMarkdown.trim()) {
              return;
            }
            setWorking(true);
            setError("");
            try {
              await onCreate(draftTitle, draftMarkdown);
              setDraftTitle("");
              setDraftMarkdown("");
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setWorking(false);
            }
          }}
        >
          <p className="eyebrow">New note</p>
          <input
            aria-label="New note title"
            className="note-title-input"
            placeholder="Note title"
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
          />
          <textarea
            aria-label="New note markdown"
            className="note-markdown"
            rows={5}
            placeholder="Markdown, links, and what you want to remember"
            value={draftMarkdown}
            onChange={(event) => setDraftMarkdown(event.target.value)}
          />
          <button
            type="submit"
            className="primary small"
            disabled={busy || working || (!draftTitle.trim() && !draftMarkdown.trim())}
          >
            Add note
          </button>
          {error && <p className="inline-error">{error}</p>}
        </form>
      )}
    </section>
  );
}
