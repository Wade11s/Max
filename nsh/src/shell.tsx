import { keymap, signal, Text, View, windowSize, type ViewRef } from "nsh";
import {
  captureUrl,
  listItems,
  open as openReaderCore,
  readerSnapshot,
  saveAgentCitation,
  saveSelection,
} from "./api/reader-core";
import type {
  CitationAnchor,
  ItemSummary,
  ReaderSnapshot,
} from "./api/types";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Field } from "./ui/Field";
import { DetailPane } from "./views/DetailPane";
import { ItemList } from "./views/ItemList";
import { ReaderPane } from "./views/ReaderPane";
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

  const selectItem = (itemId: string): void => {
    selectedItemId.set(itemId);
    activeCitation.set(null);
    pendingSelection.set(null);
    void reloadSnapshot();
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
        <Text
          role="header"
          class="px-4 pb-1 text-sm font-semibold text-sidebar-foreground"
        >
          Library
        </Text>
        <ItemList
          items={items}
          selectedId={selectedItemId}
          onSelect={selectItem}
        />
      </View>

      <View testID="main-pane" class="min-w-0 flex-1 flex-col">
        {bootError() ? (
          <BootError
            message={bootError() ?? ""}
            onRetry={() => void boot()}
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
          />
        )}
      </View>

      {isWide() ? (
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
      {!isWide() && detailOpen() ? (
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
