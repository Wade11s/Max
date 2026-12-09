import { keymap, signal, Text, View, windowSize, type ViewRef } from "nsh";
import {
  captureUrl,
  hideTodayItem,
  insightsSnapshot as fetchInsights,
  listItems,
  moveTodayItem,
  open as openReaderCore,
  readingCommand,
  readerSnapshot,
  saveAgentCitation,
  saveSelection,
  timelineSnapshot as fetchTimeline,
  todaySnapshot as fetchToday,
  unhideTodayItem,
} from "./api/reader-core";
import type {
  CitationAnchor,
  InsightsSnapshot,
  ItemSummary,
  ReaderSnapshot,
  ReadingCommandInput,
  TimelineSnapshot,
  TodaySnapshot,
} from "./api/types";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field } from "./ui/Field";
import { DetailPane } from "./views/DetailPane";
import { InsightsView } from "./views/InsightsView";
import { ItemList } from "./views/ItemList";
import { ReaderPane } from "./views/ReaderPane";
import { ReadingControls } from "./views/ReadingControls";
import { TimelineView, type TimelineMode } from "./views/TimelineView";
import { TodayView } from "./views/TodayView";
import {
  segmentsForSelection,
  type PendingSegment,
} from "./views/reader-text";


const LEFT_PANE_WIDTH = 216;
const DETAIL_PANE_WIDTH = 344;
const WIDE_MIN_WIDTH = 1120;

const MISSING_DATA_DIR =
  "No data directory is available. Set MAX_READER_DATA_DIR or launch the app from a host with a data directory.";

function resolveDataDir(): string | null {
  const fromEnv = process.env.MAX_READER_DATA_DIR;
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  return process.dataDir;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type ShellView = "library" | "today" | "timeline" | "insights";

function normalizeSnapshot(snapshot: ReaderSnapshot): ReaderSnapshot {
  const anchor = (value: CitationAnchor): CitationAnchor => ({
    ...value,
    page: value.page ?? null,
  });
  return {
    ...snapshot,
    blocks: snapshot.blocks.map((block) => ({ ...block, page: block.page ?? null })),
    passages: snapshot.passages.map(anchor),
    agentCitations: snapshot.agentCitations.map(anchor),
  };
}

function readingSuccess(input: ReadingCommandInput, next: ReaderSnapshot): string {
  switch (input.action) {
    case "open":
      return `Opened: ${next.item.title}`;
    case "progress":
      return `Progress saved: ${Math.round((input.progressBps ?? 0) / 100)}%`;
    case "finish":
      return `Finished: ${input.completionKind ?? "read"}`;
    case "reopen":
      return "Reopened";
    case "archive":
      return input.archived ? "Archived" : "Unarchived";
    case "shortlist":
      return input.shortlisted ? "Shortlisted" : "Removed from shortlist";
    case "plan":
      return input.plannedForMs != null ? "Planned for today" : "Plan cleared";
    case "triage":
      return "Triaged";
  }
}

function CaptureDialog(props: {
  open: () => boolean;
  value: () => string;
  error: () => string | null;
  busy: () => boolean;
  onOpenChange: (open: boolean) => void;
  onValue: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={props.open()}
      onOpenChange={props.onOpenChange}
      onClose={props.onClose}
      title="Capture a URL"
      description="Add an article to your library."
      testID="capture-dialog"
      footer={
        <>
          <Button
            variant="ghost"
            testID="capture-cancel-button"
            disabled={props.busy()}
            onPress={props.onCancel}
          >
            <Text class="text-foreground">Cancel</Text>
          </Button>
          <Button
            variant="primary"
            busy={props.busy()}
            disabled={props.busy()}
            testID="capture-submit-button"
            onPress={props.onSubmit}
          >
            <Text class="text-primary-foreground">Capture URL</Text>
          </Button>
        </>
      }
    >
      <Field
        label="URL"
        value={props.value()}
        onChange={props.onValue}
        error={props.error()}
        testID="capture-url-input"
        keyboardType="url"
        returnKeyType="done"
        onSubmit={props.onSubmit}
      />
    </Dialog>
  );
}

function BootError(props: { message: string; onRetry: () => void }) {
  return (
    <View class="flex-1 items-center justify-center gap-3 p-6">
      <Text role="header" class="text-base font-semibold text-foreground">
        Could not open your library
      </Text>
      <Text class="text-center text-sm text-muted-foreground">
        {props.message}
      </Text>
      <Button
        variant="primary"
        testID="retry-open-button"
        onPress={props.onRetry}
      >
        <Text class="text-primary-foreground">Try again</Text>
      </Button>
    </View>
  );
}

export function Shell() {
  const items = signal<ItemSummary[]>([]);
  const selectedItemId = signal<string | null>(null);
  const snapshot = signal<ReaderSnapshot | null>(null);
  const snapshotLoading = signal(false);
  const bootError = signal<string | null>(null);
  const status = signal("");
  const captureOpen = signal(false);
  const captureValue = signal("");
  const captureError = signal<string | null>(null);
  const captureBusy = signal(false);
  const pendingSelection = signal<PendingSegment[] | null>(null);
  const savingSelection = signal(false);
  const activeCitation = signal<CitationAnchor | null>(null);
  const detailOpen = signal(false);
  const view = signal<ShellView>("library");
  const readingBusy = signal(false);
  const today = signal<TodaySnapshot | null>(null);
  const todayLoading = signal(false);
  const todayError = signal<string | null>(null);
  const todayBusy = signal(false);
  const timeline = signal<TimelineSnapshot | null>(null);
  const timelineMode = signal<TimelineMode>("acquisition");
  const timelineLoading = signal(false);
  const timelineError = signal<string | null>(null);
  const insights = signal<InsightsSnapshot | null>(null);
  const insightsLoading = signal(false);
  const insightsError = signal<string | null>(null);
  let todayVisited = false;
  let timelineVisited = false;
  let insightsVisited = false;

  let booting = false;
  let snapshotGeneration = 0;
  let surfaceView: ViewRef | null = null;
  let captureTrigger: ViewRef | null = null;
  const blockViews = new Map<string, ViewRef>();

  const isWide = () => windowSize().width > WIDE_MIN_WIDTH;

  const reloadSnapshot = async (): Promise<void> => {
    const itemId = selectedItemId();
    if (!itemId) return;
    const generation = ++snapshotGeneration;
    snapshotLoading.set(true);
    try {
      const next = await readerSnapshot(itemId);
      if (generation !== snapshotGeneration) return;
      snapshot.set(next);
    } catch (error) {
      if (generation !== snapshotGeneration) return;
      status.set(`Could not load this item: ${errorMessage(error)}`);
    } finally {
      if (generation === snapshotGeneration) snapshotLoading.set(false);
    }
  };

  const loadToday = async (): Promise<void> => {
    todayVisited = true;
    todayLoading.set(true);
    todayError.set(null);
    try {
      today.set(await fetchToday());
    } catch (error) {
      todayError.set(`Could not load Today: ${errorMessage(error)}`);
    } finally {
      todayLoading.set(false);
    }
  };

  const loadTimeline = async (cursor?: string): Promise<void> => {
    timelineVisited = true;
    timelineLoading.set(true);
    timelineError.set(null);
    const mode = timelineMode();
    try {
      const next =
        mode === "acquisition"
          ? await fetchTimeline("acquisition", 12)
          : await fetchTimeline("completion", 0, cursor);
      if (mode !== timelineMode()) return;
      if (cursor && timeline()) {
        const previous = timeline();
        timeline.set({
          ...next,
          weeks: previous?.weeks ?? next.weeks,
          history: [...(previous?.history ?? []), ...next.history],
        });
      } else {
        timeline.set(next);
      }
    } catch (error) {
      timelineError.set(`Could not load Timeline: ${errorMessage(error)}`);
    } finally {
      timelineLoading.set(false);
    }
  };

  const loadInsights = async (): Promise<void> => {
    insightsVisited = true;
    insightsLoading.set(true);
    insightsError.set(null);
    try {
      insights.set(await fetchInsights());
    } catch (error) {
      insightsError.set(`Could not load Insights: ${errorMessage(error)}`);
    } finally {
      insightsLoading.set(false);
    }
  };

  const refreshProjections = (): void => {
    if (todayVisited) void loadToday();
    if (timelineVisited) void loadTimeline();
    if (insightsVisited) void loadInsights();
  };

  let readingTail: Promise<void> = Promise.resolve();
  const runReadingCommand = (input: ReadingCommandInput): Promise<void> => {
    const execute = async (): Promise<void> => {
      const generation = ++snapshotGeneration;
      readingBusy.set(true);
      snapshotLoading.set(true);
      try {
        const next = normalizeSnapshot(await readingCommand(input));
        readingBusy.set(false);
        if (generation !== snapshotGeneration) return;
        snapshot.set(next);
        items.update((list) =>
          list.map((item) => (item.id === next.item.id ? next.item : item)),
        );
        status.set(readingSuccess(input, next));
        refreshProjections();
      } catch (error) {
        if (generation !== snapshotGeneration) return;
        status.set(`Could not update reading state: ${errorMessage(error)}`);
        await reloadSnapshot().catch(() => undefined);
      } finally {
        readingBusy.set(false);
        if (generation === snapshotGeneration) snapshotLoading.set(false);
      }
    };
    const result = readingTail.then(execute, execute);
    readingTail = result.catch(() => undefined);
    return result;
  };

  const selectItem = (itemId: string, explicit = false): void => {
    selectedItemId.set(itemId);
    activeCitation.set(null);
    pendingSelection.set(null);
    if (explicit) {
      void runReadingCommand({ itemId, action: "open" });
    } else {
      void reloadSnapshot();
    }
  };

  const openItem = (itemId: string): void => {
    view.set("library");
    selectItem(itemId, true);
  };

  const showView = (next: ShellView): void => {
    view.set(next);
    if (next === "today") void loadToday();
    if (next === "timeline") void loadTimeline();
    if (next === "insights") void loadInsights();
  };

  const runTodayMutation = async (
    operation: () => Promise<TodaySnapshot>,
    failure: string,
  ): Promise<void> => {
    if (todayBusy()) return;
    todayBusy.set(true);
    try {
      today.set(await operation());
    } catch (error) {
      todayError.set(`${failure}: ${errorMessage(error)}`);
    } finally {
      todayBusy.set(false);
    }
  };

  const reloadItems = async (preferItemId?: string): Promise<void> => {
    const list = await listItems();
    items.set(list);
    const target = preferItemId ?? selectedItemId() ?? list[0]?.id;
    if (target && target !== selectedItemId()) {
      selectItem(target);
    } else if (target) {
      await reloadSnapshot();
    }
  };

  const boot = async (): Promise<void> => {
    if (booting) return;
    const dataDir = resolveDataDir();
    if (!dataDir) {
      bootError.set(MISSING_DATA_DIR);
      return;
    }
    booting = true;
    bootError.set(null);
    try {
      await openReaderCore(dataDir);
      await reloadItems();
    } catch (error) {
      bootError.set(`Could not open your library: ${errorMessage(error)}`);
    } finally {
      booting = false;
    }
  };
  void boot();

  keymap.bind(
    "mod+a",
    () => {
      surfaceView?.selectAll();
    },
    { when: "notEditing" },
  );

  const handleSelection = (
    text: string,
    start: number | null | undefined,
  ): void => {
    const current = snapshot();
    if (!text || !current) {
      return;
    }
    pendingSelection.set(segmentsForSelection(current.blocks, text, start));
  };

  const claimLabel = (
    current: ReaderSnapshot,
    segment: PendingSegment,
  ): string => {
    const block = current.blocks.find((candidate) => candidate.id === segment.blockId);
    const paragraph = block ? block.ordinal + 1 : "?";
    return `User-saved citation (paragraph ${paragraph}, runes ${segment.startRune}-${segment.endRune})`;
  };

  const savePendingSelection = async (
    mode: "selection" | "agent",
  ): Promise<void> => {
    const pending = pendingSelection();
    const current = snapshot();
    if (!pending || !current || savingSelection()) return;
    const claims = pending.map((segment) => claimLabel(current, segment));
    savingSelection.set(true);
    try {
      for (let i = 0; i < pending.length; i++) {
        const segment = pending[i];
        const input = {
          itemId: current.item.id,
          versionId: current.versionId,
          blockId: segment.blockId,
          startRune: segment.startRune,
          endRune: segment.endRune,
        };
        if (mode === "agent") {
          await saveAgentCitation({ ...input, claimText: claims[i] });
        } else {
          await saveSelection(input);
        }
      }
      surfaceView?.clearSelection();
      pendingSelection.set(null);
      await reloadSnapshot();
      if (mode === "agent") {
        status.set(
          pending.length > 1
            ? `Agent citations saved (${pending.length} paragraphs)`
            : `Agent citation saved: ${claims[0]}`,
        );
      } else {
        status.set(
          pending.length > 1
            ? `Selection saved in ${pending.length} paragraphs`
            : "Selection saved",
        );
      }
    } catch (error) {
      status.set(
        mode === "agent"
          ? `Could not save Agent citation: ${errorMessage(error)}`
          : `Could not save selection: ${errorMessage(error)}`,
      );
      await reloadSnapshot().catch(() => undefined);
    } finally {
      savingSelection.set(false);
    }
  };

  const clearPendingSelection = (): void => {
    surfaceView?.clearSelection();
    pendingSelection.set(null);
  };

  const activateCitation = (anchor: CitationAnchor): void => {
    activeCitation.set(anchor);
    status.set(`Showing citation: ${anchor.quote}`);
    const view = blockViews.get(anchor.blockId);
    if (view) {
      setTimeout(() => {
        view.reveal({ vertical: "center" });
      }, 0);
    }
  };

  const submitCapture = async (): Promise<void> => {
    if (captureBusy()) return;
    const url = captureValue().trim();
    if (!url) {
      captureError.set("Enter a URL to capture.");
      return;
    }
    captureBusy.set(true);
    captureError.set(null);
    try {
      const outcome = await captureUrl(url);
      captureOpen.set(false);
      captureValue.set("");
      await reloadItems(outcome.item.id);
      status.set(
        outcome.duplicate
          ? "Already in your library"
          : `Captured: ${outcome.item.title}`,
      );
    } catch (error) {
      captureError.set(errorMessage(error));
    } finally {
      captureBusy.set(false);
    }
  };

  const openCapture = (): void => {
    captureError.set(null);
    captureOpen.set(true);
  };

  return (
    <View testID="shell" class="flex-1 flex-row bg-background">
      <View
        testID="left-pane"
        style={{ width: LEFT_PANE_WIDTH }}
        class="flex-col border-r border-border bg-sidebar"
      >
        <Text class="px-4 pt-4 text-base font-semibold text-sidebar-foreground">
          Max Reader
        </Text>
        <View class="px-3 py-3">
          <Button
            ref={(node) => {
              captureTrigger = node;
            }}
            variant="primary"
            testID="capture-button"
            onPress={openCapture}
            class="w-full"
          >
            <Text class="text-primary-foreground">Capture</Text>
          </Button>
        </View>
        <View class="gap-1 px-3 pb-3">
          <Button
            variant="ghost"
            selected={view() === "today"}
            testID="nav-today-button"
            accessibilityLabel="Today"
            onPress={() => showView("today")}
            class="w-full justify-start"
          >
            <Text class="text-foreground">Today</Text>
          </Button>
          <Button
            variant="ghost"
            selected={view() === "library"}
            testID="nav-library-button"
            accessibilityLabel="Library"
            onPress={() => showView("library")}
            class="w-full justify-start"
          >
            <Text class="text-foreground">Library</Text>
          </Button>
          <Button
            variant="ghost"
            selected={view() === "timeline"}
            testID="nav-timeline-button"
            accessibilityLabel="Timeline"
            onPress={() => showView("timeline")}
            class="w-full justify-start"
          >
            <Text class="text-foreground">Timeline</Text>
          </Button>
          <Button
            variant="ghost"
            selected={view() === "insights"}
            testID="nav-insights-button"
            accessibilityLabel="Insights"
            onPress={() => showView("insights")}
            class="w-full justify-start"
          >
            <Text class="text-foreground">Insights</Text>
          </Button>
        </View>
        <Text
          role="header"
          class="px-4 pb-1 text-sm font-semibold text-sidebar-foreground"
        >
          Library
        </Text>
        <ItemList
          items={items}
          selectedId={selectedItemId}
          onSelect={(itemId) => selectItem(itemId, true)}
        />
      </View>

      <View testID="main-pane" class="min-w-0 flex-1 flex-col">
        {bootError() ? (
          <BootError
            message={bootError() ?? ""}
            onRetry={() => void boot()}
          />
        ) : view() === "today" ? (
          <TodayView
            snapshot={today}
            loading={todayLoading}
            error={todayError}
            busy={todayBusy}
            onOpen={openItem}
            onMove={(itemId, delta) =>
              void runTodayMutation(() => moveTodayItem(itemId, delta), "Could not move item")
            }
            onHide={(itemId) =>
              void runTodayMutation(() => hideTodayItem(itemId), "Could not hide item")
            }
            onUnhide={(itemId) =>
              void runTodayMutation(() => unhideTodayItem(itemId), "Could not unhide item")
            }
          />
        ) : view() === "timeline" ? (
          <TimelineView
            snapshot={timeline}
            mode={timelineMode}
            loading={timelineLoading}
            error={timelineError}
            onModeChange={(mode) => {
              timelineMode.set(mode);
              void loadTimeline();
            }}
            onLoadMore={() => void loadTimeline(timeline()?.nextCursor ?? undefined)}
            onOpen={openItem}
          />
        ) : view() === "insights" ? (
          <InsightsView
            snapshot={insights}
            loading={insightsLoading}
            error={insightsError}
          />
        ) : (
          <ReaderPane
            snapshot={snapshot}
            loading={snapshotLoading}
            status={status}
            pending={pendingSelection}
            saving={savingSelection}
            onSurfaceRef={(view) => {
              surfaceView = view;
            }}
            onSelection={handleSelection}
            active={activeCitation}
            onSaveSelection={() => void savePendingSelection("selection")}
            onSaveAgentCitation={() => void savePendingSelection("agent")}
            onClearSelection={clearPendingSelection}
            registerBlockView={(blockId, view) => {
              blockViews.set(blockId, view);
            }}
            headerAccessory={
              !isWide() ? (
                <Button
                  variant="secondary"
                  size="sm"
                  testID="details-button"
                  expanded={detailOpen()}
                  accessibilityLabel={
                    detailOpen() ? "Hide details" : "Show details"
                  }
                  onPress={() => detailOpen.update((open) => !open)}
                >
                  <Text class="text-secondary-foreground">
                    {detailOpen() ? "Hide details" : "Details"}
                  </Text>
                </Button>
              ) : null
            }
            readingControls={
              <ReadingControls
                snapshot={snapshot}
                busy={readingBusy}
                onCommand={(input) => void runReadingCommand(input)}
              />
            }
          />
        )}
      </View>

      {isWide() && view() === "library" ? (
        <View
          testID="details-pane"
          style={{ width: DETAIL_PANE_WIDTH }}
          class="flex-col border-l border-border bg-card"
        >
          <DetailPane
            snapshot={snapshot}
            active={activeCitation}
            onActivate={activateCitation}
          />
        </View>
      ) : null}
      {!isWide() && detailOpen() && view() === "library" ? (
        <View
          testID="details-overlay"
          style={{
            width: DETAIL_PANE_WIDTH,
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
          }}
          class="flex-col border-l border-border bg-card shadow-lg"
        >
          <DetailPane
            snapshot={snapshot}
            active={activeCitation}
            onActivate={activateCitation}
            onClose={() => detailOpen.set(false)}
          />
        </View>
      ) : null}

      <CaptureDialog
        open={captureOpen}
        value={captureValue}
        error={captureError}
        busy={captureBusy}
        onOpenChange={(open) => {
          captureOpen.set(open);
          if (!open) setTimeout(() => captureTrigger?.focus(), 0);
        }}
        onValue={(value) => captureValue.set(value)}
        onSubmit={() => void submitCapture()}
        onCancel={() => captureOpen.set(false)}
        onClose={() => {
          setTimeout(() => captureTrigger?.focus(), 0);
        }}
      />
    </View>
  );
}
