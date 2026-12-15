import { computed, Scroll, signal, View } from "nsh";
import { Text } from "../ui/Text";
import type { NoteListItem, NotesOverview } from "../api/types";
import { Button } from "nsh-longbridge";
import { RowButton } from "../ui/RowButton";
import { MicroLabel } from "../ui/Type";

export function NotesOverviewView(props: {
  overview: () => NotesOverview | null;
  loading: () => boolean;
  error: () => string | null;
  onOpenItem: (itemId: string) => void;
}) {
  const selectedId = signal<string | null>(null);
  const selected = computed<NoteListItem | null>(() => {
    const notes = props.overview()?.notes ?? [];
    return notes.find((note) => note.id === selectedId()) ?? notes[0] ?? null;
  });
  return (
    <View testID="notes-overview" class="min-w-0 flex-1 flex-row bg-canvas">
      <View class="w-72 flex-col border-r border-border bg-panel">
        <View class="flex-row items-baseline justify-between border-b border-border px-4 py-3">
          <Text role="header" class="text-xl font-semibold text-foreground">Notes</Text>
          <Text class="text-sm text-muted-foreground">
            {props.overview()?.notes.length ?? 0}
          </Text>
        </View>
        <Scroll testID="notes-overview-list" class="flex-1">
          <If when={props.loading()}>
            <Text class="p-4 text-body text-muted-foreground">Loading Notes</Text>
          </If>
          <If when={props.error()}>
            <Text role="alert" class="p-4 text-body text-destructive">{props.error()}</Text>
          </If>
          <If when={(props.overview()?.notes.length ?? 0) === 0 && !props.loading()}>
            <Text class="p-4 text-body text-muted-foreground">
              No notes yet. Save a note from any item's inspector.
            </Text>
          </If>
          <Each of={props.overview()?.notes ?? []} key={(note) => note.id}>
            {(note) => (
              <RowButton
                variant="ghost"
                selected={selected()?.id === note().id}
                testID={`notes-overview-note-${note().id}`}
                accessibilityLabel={note().title || "Untitled note"}
                onPress={() => selectedId.set(note().id)}
                layout="row"
              >
                <Text class="text-body font-medium text-foreground">
                  {note().title || "Untitled note"}
                </Text>
                <Text class="text-sm text-muted-foreground">
                  {`${note().contentTitle} · revision ${note().revision}`}
                </Text>
              </RowButton>
            )}
          </Each>
          <If when={props.overview()?.hasMore}>
            <Text class="p-4 text-sm text-muted-foreground">
              Showing the newest 50 notes.
            </Text>
          </If>
        </Scroll>
      </View>
      <Scroll testID="notes-overview-detail" class="min-w-0 flex-1">
        <If when={selected()} else={<View class="flex-1 items-center justify-center p-8"><Text class="text-body text-muted-foreground">{(props.overview()?.notes.length ?? 0) === 0 ? "No notes yet. Save a note from any item's inspector." : "Select a note to read it."}</Text></View>}>
          {(note) => (
            <View class="mx-auto w-full max-w-3xl gap-4 p-6">
              <View class="gap-2 border-b border-border pb-4">
                <Text class="text-sm text-muted-foreground">Notes · Markdown</Text>
                <Text role="header" class="text-2xl font-semibold text-foreground">
                  {note().title || "Untitled note"}
                </Text>
                <Text class="text-sm text-muted-foreground">
                  {`Revision ${note().revision} · saved locally`}
                </Text>
                <Button
                  variant="ghost"
                  size="sm"
                  testID="notes-overview-source"
                  accessibilityLabel={`Open source: ${note().contentTitle}`}
                  onPress={() => props.onOpenItem(note().contentId)}
                  class="self-start px-0"
                >
                  <Text class="text-primary-ink">{`Linked: ${note().contentTitle}`}</Text>
                </Button>
                <If when={note().sourceUrl}>
                  <Text class="text-sm text-muted-foreground">{note().sourceUrl}</Text>
                </If>
              </View>
              <Text family="serif" testID="notes-overview-markdown" class="text-base leading-7 text-foreground">
                {note().markdown}
              </Text>
              <View class="gap-1 rounded-lg border border-primary-line bg-primary-tint p-3">
                <MicroLabel label="Revision history" class="text-primary-ink" />
                <Text class="text-body text-ink-secondary">
                  Agent saves create a new revision. Your earlier revisions remain stored.
                </Text>
              </View>
            </View>
          )}
        </If>
      </Scroll>
    </View>
  );
}
