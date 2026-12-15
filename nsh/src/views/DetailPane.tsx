import { computed, effect, Scroll, signal, View } from "nsh";
import { Text } from "../ui/Text";
import {
  explainFailure,
  type CitationAnchor,
  type Note,
  type NotesSnapshot,
  type ReaderSnapshot,
} from "../api/types";
import { Button } from "nsh-longbridge";
import { CitationCard } from "../ui/CitationCard";
import { ContextCard } from "../ui/ContextCard";
import { InspectorTabs, type InspectorTab } from "../ui/InspectorTabs";
import { MicroLabel } from "../ui/Type";
import { AgentPanel, type AgentPanelProps } from "./AgentPanel";
import { NotesPanel } from "./NotesPanel";
import { RelationsPanel, type RelationsPanelProps } from "./RelationsPanel";
import { TagsPanel, type TagsPanelProps } from "./TagsPanel";

function sameAnchor(a: CitationAnchor | null, b: CitationAnchor): boolean {
  return (
    !!a &&
    a.blockId === b.blockId &&
    a.startRune === b.startRune &&
    a.endRune === b.endRune
  );
}

function AnchorSection(props: {
  title: string;
  anchors: () => CitationAnchor[];
  active: () => CitationAnchor | null;
  label: string;
  testIDPrefix: string;
  emptyText: string;
  onActivate: (anchor: CitationAnchor) => void;
}) {
  return (
    <View class="gap-2 border-t border-border pt-3">
      <MicroLabel role="header" label={props.title} class="text-muted-foreground" />
      <If
        when={props.anchors().length > 0}
        else={<Text class="text-body text-muted-foreground">{props.emptyText}</Text>}
      >
        <Each
          of={props.anchors()}
          key={(anchor, index) =>
            `${anchor.blockId}:${anchor.startRune}-${anchor.endRune}:${index}`
          }
        >
          {(anchor, index) => (
            <CitationCard
              anchor={anchor}
              active={props.active}
              label={props.label}
              testID={`${props.testIDPrefix}-${index()}`}
              onActivate={props.onActivate}
            />
          )}
        </Each>
      </If>
    </View>
  );
}

function SelectedContext(props: {
  active: () => CitationAnchor | null;
  snapshot: () => ReaderSnapshot;
}) {
  return (
    <If when={props.active()}>
      <ContextCard
        quote={props.active()?.quote ?? ""}
        metadata={`Version ${props.snapshot().ordinal} · ${props.active()?.blockId ?? ""} · ${props.snapshot().item.canonicalUrl || "Local PDF"}`}
      />
    </If>
  );
}

export function DetailPane(props: {
  snapshot: () => ReaderSnapshot | null;
  active: () => CitationAnchor | null;
  onActivate: (anchor: CitationAnchor) => void;
  notes: () => NotesSnapshot | null;
  notesLoading: () => boolean;
  notesError: () => string | null;
  noteEditorOpen: () => boolean;
  noteEditing: () => Note | null;
  noteTitle: () => string;
  noteMarkdown: () => string;
  noteError: () => string | null;
  noteBusy: () => boolean;
  onNoteTitle: (value: string) => void;
  onNoteMarkdown: (value: string) => void;
  onSaveNote: () => void;
  onCancelNote: () => void;
  onNewNote: (linkSelection: boolean) => void;
  onEditNote: (note: Note) => void;
  onLinkNote: (note: Note) => void;
  tagsPanel: TagsPanelProps;
  relationsPanel: RelationsPanelProps;
  agentPanel: AgentPanelProps;
  request?: () => { tab: InspectorTab; serial: number } | null;
  onTabChange?: (tab: InspectorTab) => void;
  onOpenReader?: () => void;
  onToggleArchive?: () => void;
  onToggleShortlist?: () => void;
  onRetry?: () => void;
  onRefresh?: () => void;
  retrying?: () => boolean;
  onClose?: () => void;
}) {
  const initialItemId = props.snapshot()?.item.id ?? null;
  const tab = signal<InspectorTab>(initialItemId ? props.request?.()?.tab ?? "summary" : "summary");
  let previousItemId: string | null = initialItemId;
  let previousRequestSerial = props.request?.()?.serial ?? null;
  const changeTab = (next: InspectorTab): void => {
    tab.set(next);
    props.onTabChange?.(next);
  };
  effect(() => {
    const itemId = props.snapshot()?.item.id ?? null;
    const request = props.request?.() ?? null;
    if (itemId !== previousItemId) {
      previousItemId = itemId;
      previousRequestSerial = request?.serial ?? null;
      changeTab("summary");
    } else if (request && request.serial !== previousRequestSerial) {
      previousRequestSerial = request.serial;
      changeTab(request.tab);
    }
  });
  const activePassage = computed(() => {
    const active = props.active();
    if (!active) return null;
    return (
      props.snapshot()?.passages.find((anchor) => sameAnchor(active, anchor)) ??
      null
    );
  });
  return (
    <View class="min-h-0 flex-1 flex-col bg-panel">
      <View class="flex-row items-center justify-between gap-2 px-4 pb-2 pt-4">
        <View class="flex-row items-baseline gap-2">
          <Text role="header" class="text-base font-semibold text-foreground">
            Details
          </Text>
          <MicroLabel label="Selected item" class="text-muted-foreground" />
        </View>
        <If when={props.onClose}>
          <Button
            variant="ghost"
            size="sm"
            testID="close-details-button"
            accessibilityLabel="Close details"
            onPress={() => props.onClose?.()}
          >
            <Text class="text-foreground">Close details</Text>
          </Button>
        </If>
      </View>
      <If
        when={props.snapshot()}
        else={
          <Scroll testID="details-scroll" class="flex-1">
            <Text class="border-t border-border p-4 text-body text-muted-foreground">
              Select an item to see its details.
            </Text>
          </Scroll>
        }
      >
        {(snapshot) => (
          <View class="min-h-0 flex-1 flex-col">
            <View class="gap-2 px-4 pb-3">
              <Text role="header" class="text-lg font-semibold leading-snug text-foreground">
                {snapshot().item.title}
              </Text>
              <Text class="text-sm leading-relaxed text-muted-foreground">
                {snapshot().item.canonicalUrl || "Local PDF"}
              </Text>
              <Text class="text-sm text-muted-foreground">
                {`${snapshot().item.contentType.replaceAll("_", " ")} · Version ${snapshot().ordinal}`}
              </Text>
              <Text testID="detail-reading-state" class="text-sm text-muted-foreground">
                {`Reading: ${snapshot().item.readingState ?? "unread"}${snapshot().item.completionKind ? ` · ${snapshot().item.completionKind}` : ""} · ${Math.round((snapshot().item.progressBps ?? 0) / 100)}%`}
              </Text>
              <View class="flex-row flex-wrap gap-1">
                <If when={(snapshot().item.archivedAtMs ?? null) !== null}>
                  <View class="rounded-sm border border-border px-2 py-0.5"><Text class="text-sm text-muted-foreground">Archived</Text></View>
                </If>
                <If when={(snapshot().item.shortlistedAtMs ?? null) !== null}>
                  <View class="rounded-sm border border-border px-2 py-0.5"><Text class="text-sm text-muted-foreground">Shortlisted</Text></View>
                </If>
                <If when={(snapshot().item.plannedForMs ?? null) !== null}>
                  <View class="rounded-sm border border-border px-2 py-0.5"><Text class="text-sm text-muted-foreground">Planned for today</Text></View>
                </If>
                <If when={snapshot().latestVersionState === "failed"}>
                  <View class="rounded-sm bg-danger-tint px-2 py-0.5"><Text class="text-sm text-destructive">Extraction failed</Text></View>
                </If>
              </View>
              <View class="flex-row flex-wrap gap-2 pt-1">
                <If when={props.onOpenReader}>
                  <Button variant="secondary" size="sm" testID="detail-read-button" onPress={props.onOpenReader}>
                    <Text class="text-secondary-foreground">Read</Text>
                  </Button>
                </If>
                <If when={props.onToggleArchive}>
                  <Button variant="ghost" size="sm" testID="detail-archive-button" onPress={props.onToggleArchive}>
                    <Text class="text-foreground">{snapshot().item.archivedAtMs ? "Unarchive" : "Archive"}</Text>
                  </Button>
                </If>
                <If when={props.onToggleShortlist}>
                  <Button variant="ghost" size="sm" testID="detail-shortlist-button" onPress={props.onToggleShortlist}>
                    <Text class="text-foreground">{snapshot().item.shortlistedAtMs ? "Remove from shortlist" : "Shortlist"}</Text>
                  </Button>
                </If>
                <If when={snapshot().item.canonicalUrl !== "" && !snapshot().failureCode && props.onRefresh !== undefined}>
                  <Button
                    variant="ghost"
                    size="sm"
                    testID="detail-refresh-button"
                    accessibilityLabel="Refresh from source"
                    loading={props.retrying?.() ?? false}
                    disabled={props.retrying?.() ?? false}
                    onPress={() => props.onRefresh?.()}
                  >
                    <Text class="text-foreground">Refresh</Text>
                  </Button>
                </If>
              </View>
            </View>
            <InspectorTabs value={tab} onChange={changeTab} />
            <Scroll testID="details-scroll" class="min-h-0 flex-1">
              <View class="gap-4 p-4">
                <If when={tab() === "summary"}>
                  <View class="gap-4">
                    <SelectedContext active={props.active} snapshot={snapshot} />
                    <If when={snapshot().failureCode}>
                      <View testID="detail-failure" class="gap-2 rounded-lg border border-danger-line bg-danger-tint p-3">
                        <Text testID="detail-failure-code" class="text-body font-semibold text-destructive">
                          {`${snapshot().readable ? "Refresh" : "Capture"} failed (${snapshot().failureCode})`}
                        </Text>
                        <Text class="text-body leading-relaxed text-ink-secondary">
                          {snapshot().readable
                            ? "The last refresh failed. The saved version is still readable."
                            : explainFailure(snapshot().failureCode ?? "", snapshot().failureMessage)}
                        </Text>
                        <If when={props.onRetry}>
                          <Button
                            variant="default"
                            size="sm"
                            testID="detail-retry-button"
                            accessibilityLabel={snapshot().readable ? "Retry refresh" : "Retry capture"}
                            loading={props.retrying?.() ?? false}
                            disabled={props.retrying?.() ?? false}
                            onPress={() => props.onRetry?.()}
                            class="self-start"
                          >
                            <Text class="text-primary-foreground">Retry extraction</Text>
                          </Button>
                        </If>
                      </View>
                    </If>
                    <If when={snapshot().readable !== false}>
                      <AnchorSection title="Saved selections" anchors={() => snapshot().passages} active={props.active} label="Show saved selection" testIDPrefix="saved-selection" emptyText="No saved selections yet." onActivate={props.onActivate} />
                      <AnchorSection title="Agent citations" anchors={() => snapshot().agentCitations} active={props.active} label="Show Agent citation" testIDPrefix="agent-citation" emptyText="No Agent citations yet." onActivate={props.onActivate} />
                      <AgentPanel {...props.agentPanel} mode="summary" />
                    </If>
                  </View>
                </If>
                <If when={tab() === "chat"}>
                  <View class="gap-4">
                    <SelectedContext active={props.active} snapshot={snapshot} />
                    <AgentPanel {...props.agentPanel} mode="chat" />
                  </View>
                </If>
                <If when={tab() === "relations"}>
                  <If when={snapshot().readable !== false} else={<Text class="text-body text-muted-foreground">Relations are unavailable until a readable version exists.</Text>}>
                    <RelationsPanel {...props.relationsPanel} />
                  </If>
                </If>
                <If when={tab() === "notes"}>
                  <View class="gap-4">
                    <SelectedContext active={props.active} snapshot={snapshot} />
                    <NotesPanel
                      snapshot={props.notes}
                      loading={props.notesLoading}
                      error={props.notesError}
                      activePassage={activePassage}
                      onNew={props.onNewNote}
                      onEdit={props.onEditNote}
                      onLink={props.onLinkNote}
                      editorOpen={props.noteEditorOpen}
                      editing={props.noteEditing}
                      title={props.noteTitle}
                      markdown={props.noteMarkdown}
                      editorError={props.noteError}
                      editorBusy={props.noteBusy}
                      onTitle={props.onNoteTitle}
                      onMarkdown={props.onNoteMarkdown}
                      onSave={props.onSaveNote}
                      onCancel={props.onCancelNote}
                    />
                  </View>
                </If>
                <If when={tab() === "tags"}>
                  <TagsPanel {...props.tagsPanel} />
                </If>
              </View>
            </Scroll>
          </View>
        )}
      </If>
    </View>
  );
}
