import type { Note, NoteEditResult, NoteRevision } from "../mygo";
import { NotesPanel } from "../components/NotesPanel";

type Props = {
  notes: Note[];
  loading: boolean;
  busy: boolean;
  onCreate: (title: string, markdown: string) => Promise<void>;
  onUpdate: (note: Note, title: string, markdown: string) => Promise<NoteEditResult>;
  onRevisions: (noteID: string) => Promise<NoteRevision[]>;
  onOpenSource: (contentID: string, blockID?: string) => void;
};

export function NotesView({
  notes,
  loading,
  busy,
  onCreate,
  onUpdate,
  onRevisions,
  onOpenSource,
}: Props) {
  return (
    <div className="notes-view">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Notes</p>
          <h2>Durable Markdown, append-only revisions</h2>
        </div>
        <p className="muted-copy">
          Notes keep source links and every revision. An Agent edit never overwrites yours
          silently.
        </p>
      </div>
      {loading && notes.length === 0 ? (
        <p className="muted-copy">Loading notes…</p>
      ) : (
        <NotesPanel
          notes={notes}
          busy={busy}
          onCreate={onCreate}
          onUpdate={onUpdate}
          onRevisions={onRevisions}
          onOpenSource={onOpenSource}
          emptyMessage="No notes yet. Write the first one below."
        />
      )}
    </div>
  );
}
