import { View } from "nsh";
import { Text } from "../ui/Text";
import type { CitationAnchor, Note, NotesSnapshot } from "../api/types";
import { Button } from "nsh-longbridge";
import { Field } from "../ui/Field";

function NoteRow(props: {
  note: () => Note;
  index: () => number;
  links: () => NotesSnapshot["links"];
  canLink: () => boolean;
  onEdit: (note: Note) => void;
  onLink: (note: Note) => void;
}) {
  const note = () => props.note();
  const title = () => note().title.trim() || "Untitled note";
  const linkCount = () =>
    props.links().filter((link) => link.noteId === note().id).length;
  return (
    <View class="gap-2 rounded-md border border-border p-3">
      <View class="gap-1">
        <Text class="text-body font-medium text-foreground">{title()}</Text>
        <Text class="text-sm text-muted-foreground">
          {`Revision ${note().revision} · ${linkCount()} source ${linkCount() === 1 ? "link" : "links"}`}
        </Text>
        <Text family="serif" class="text-body text-muted-foreground">{note().markdown}</Text>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Button
          variant="ghost"
          size="sm"
          testID={`note-edit-${props.index()}`}
          accessibilityLabel={`Edit note: ${title()}`}
          onPress={() => props.onEdit(note())}
        >
          <Text class="text-foreground">Edit</Text>
        </Button>
        <If when={props.canLink()}>
          <Button
            variant="ghost"
            size="sm"
            testID={`note-link-${props.index()}`}
            accessibilityLabel={`Link selected passage to: ${title()}`}
            onPress={() => props.onLink(note())}
          >
            <Text class="text-foreground">Link selection</Text>
          </Button>
        </If>
      </View>
    </View>
  );
}

export function NotesPanel(props: {
  snapshot: () => NotesSnapshot | null;
  loading: () => boolean;
  error: () => string | null;
  activePassage: () => CitationAnchor | null;
  onNew: (linkSelection: boolean) => void;
  onEdit: (note: Note) => void;
  onLink: (note: Note) => void;
  editorOpen: () => boolean;
  editing: () => Note | null;
  title: () => string;
  markdown: () => string;
  editorError: () => string | null;
  editorBusy: () => boolean;
  onTitle: (value: string) => void;
  onMarkdown: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <View testID="notes-panel" class="gap-2 border-t border-border pt-3">
      <Text role="header" class="text-body font-semibold text-foreground">
        Notes
      </Text>
      <View class="flex-row flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          testID="note-new-button"
          accessibilityLabel="New note"
          onPress={() => props.onNew(false)}
        >
          <Text class="text-secondary-foreground">New note</Text>
        </Button>
        <If when={props.activePassage()}>
          <Button
            variant="secondary"
            size="sm"
            testID="note-from-selection-button"
            accessibilityLabel="New note linked to selected passage"
            onPress={() => props.onNew(true)}
          >
            <Text class="text-secondary-foreground">Note + link selection</Text>
          </Button>
        </If>
      </View>
      <If when={props.editorOpen()}>
        <View testID="note-editor" class="gap-3 rounded-md border border-border p-3">
          <Text class="text-body font-medium text-foreground">
            {props.editing()
              ? `Edit note · revision ${props.editing()?.revision}`
              : "New note"}
          </Text>
          <Field
            label="Note title"
            testID="note-title-input"
            value={props.title()}
            onChange={props.onTitle}
            maxLength={200}
            autoFocus
          />
          <Field
            label="Markdown"
            testID="note-markdown-input"
            value={props.markdown()}
            onChange={props.onMarkdown}
            multiline
            maxLength={20000}
          />
          <If when={props.editorError()}>
            <Text role="alert" class="text-body text-destructive">
              {props.editorError()}
            </Text>
          </If>
          <View class="flex-row justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              testID="note-cancel-button"
              onPress={props.onCancel}
            >
              <Text class="text-foreground">Cancel</Text>
            </Button>
            <Button
              variant="default"
              size="sm"
              testID="note-save-button"
              accessibilityLabel="Save note"
              disabled={props.editorBusy()}
              onPress={props.onSave}
            >
              <Text class="text-primary-foreground">
                {props.editorBusy() ? "Saving…" : "Save note"}
              </Text>
            </Button>
          </View>
        </View>
      </If>
      <If when={props.loading()}>
        <Text class="text-body text-muted-foreground">Loading notes…</Text>
      </If>
      <If when={props.error()}>
        <Text role="alert" class="text-body text-destructive">
          {props.error()}
        </Text>
      </If>
      <If when={props.snapshot()}>
        {(snapshot) => (
          <View class="gap-2">
            <If
              when={snapshot().notes.length > 0}
              else={
                <Text class="text-body text-muted-foreground">
                  No notes for this item yet.
                </Text>
              }
            >
              <Each of={snapshot().notes} key={(note) => note.id}>
                {(note, index) => (
                  <NoteRow
                    note={note}
                    index={index}
                    links={() => snapshot().links}
                    canLink={() => props.activePassage() !== null}
                    onEdit={props.onEdit}
                    onLink={props.onLink}
                  />
                )}
              </Each>
            </If>
            <If when={snapshot().hasMoreNotes || snapshot().hasMoreLinks}>
              <Text class="text-sm text-muted-foreground">
                Some notes or source links are outside this bounded view.
              </Text>
            </If>
          </View>
        )}
      </If>
    </View>
  );
}
