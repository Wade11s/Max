import { computed, Scroll, View, type ViewRef } from "nsh";
import { Text } from "../ui/Text";
import { TextView } from "nsh/base";
import { explainFailure, type CitationAnchor, type ReaderSnapshot, type TextBlock } from "../api/types";
import { Button } from "nsh-longbridge";
import { SelectionToolbar } from "../ui/SelectionToolbar";
import { buildBlockDocument, type PendingSegment } from "./reader-text";

function ReaderBlock(props: {
  block: () => TextBlock;
  active: () => CitationAnchor | null;
  registerView: (blockId: string, view: ViewRef) => void;
}) {
  const anchors = computed(() => {
    const active = props.active();
    return active && active.blockId === props.block().id ? [active] : [];
  });
  const document = computed(() =>
    buildBlockDocument(props.block(), anchors()),
  );
  return (
    <View
      ref={(node) => props.registerView(props.block().id, node)}
      testID={`reader-block-${props.block().ordinal}`}
    >
      <TextView
        testID={`reader-text-${props.block().ordinal}`}
        document={document()}
        selectable={false}
        classes={{
          root: "text-foreground",
          paragraph: "font-serif text-base leading-7",
          heading1: "font-serif text-xl font-semibold leading-8 text-foreground",
          heading2: "font-serif text-lg font-semibold leading-7 text-foreground",
          blockquote: "font-serif border-l-2 border-border pl-3 text-muted-foreground",
          code: "font-mono text-body",
          highlight: "bg-highlight text-foreground",
        }}
      />
    </View>
  );
}

export function ReaderPane(props: {
  snapshot: () => ReaderSnapshot | null;
  loading: () => boolean;
  status: () => string;
  pending: () => PendingSegment[] | null;
  saving: () => boolean;
  onSurfaceRef: (view: ViewRef) => void;
  onSelection: (text: string, start: number | null | undefined) => void;
  active: () => CitationAnchor | null;
  onSaveSelection: () => void;
  onSaveAgentCitation: () => void;
  onClearSelection: () => void;
  onRetry?: () => void;
  retrying?: () => boolean;
  registerBlockView: (blockId: string, view: ViewRef) => void;
  headerAccessory?: import("nsh").JSX.Element;
  readingControls?: import("nsh").JSX.Element;
}) {
  const pendingCount = () => props.pending()?.length ?? 0;
  return (
    <View class="min-w-0 flex-1 flex-col" style={{ position: "relative" }}>
      <View class="border-b border-border px-6 py-4">
        <View class="w-full flex-row items-start gap-3">
          <View class="min-w-0 flex-1 gap-1">
        <If
          when={props.snapshot()}
          else={
            <Text role="header" class="text-xl font-semibold text-foreground">
              {props.loading() ? "Loading reader" : "Reader"}
            </Text>
          }
        >
          {(snapshot) => (
            <View class="gap-1">
              <Text role="header" class="text-2xl font-semibold leading-tight text-foreground">
                {snapshot().item.title}
              </Text>
              <Text class="text-sm text-muted-foreground">
                {snapshot().item.canonicalUrl}
              </Text>
            </View>
          )}
        </If>
        <If when={props.status()}>
          <Text testID="shell-status" class="text-body text-muted-foreground">
            {props.status()}
          </Text>
        </If>
          </View>
          {props.headerAccessory}
        </View>
      </View>
      {props.readingControls}

      <Scroll testID="reader-scroll" class="flex-1">
        <If
          when={props.snapshot()}
          else={
            <View class="items-center px-6 py-16">
              <Text class="text-center text-body text-muted-foreground">
                Select an item from the Library to start reading.
              </Text>
            </View>
          }
        >
          {(snapshot) => (
            <View>
              <If when={snapshot().failureCode}>
                <View
                  testID="reader-failure"
                  class="mx-auto w-full max-w-2xl flex-col gap-2 px-6 pt-6"
                >
                  <Text class="self-start rounded-sm bg-danger-tint px-2 py-1 text-sm font-medium text-destructive">
                    {snapshot().readable ? "Refresh failed" : "Failed to capture"}
                  </Text>
                  <Text
                    testID="reader-failure-code"
                    class="text-body font-semibold text-foreground"
                  >
                    {`${snapshot().readable ? "Refresh" : "Capture"} failed (${snapshot().failureCode})`}
                  </Text>
                  <Text class="text-body text-muted-foreground">
                    {snapshot().readable
                      ? "The last refresh failed. The saved version is still readable."
                      : explainFailure(snapshot().failureCode ?? "", snapshot().failureMessage)}
                  </Text>
                  <If when={props.onRetry}>
                    <Button
                      variant="secondary"
                      size="sm"
                      testID="retry-capture-button"
                      accessibilityLabel={snapshot().readable ? "Retry refresh" : "Retry capture"}
                      loading={props.retrying?.() ?? false}
                      disabled={props.retrying?.() ?? false}
                      onPress={() => props.onRetry?.()}
                      class="self-start"
                    >
                      <Text class="text-secondary-foreground">Retry</Text>
                    </Button>
                  </If>
                </View>
              </If>
              <View
                ref={props.onSurfaceRef}
                testID="reader-surface"
                selectable={true}
                onSelectionChange={(e) =>
                  props.onSelection(e.text, e.start)
                }
                class="mx-auto w-full max-w-xl flex-col gap-5 px-6 py-8"
              >
                <Each of={snapshot().blocks} key={(block) => block.id}>
                  {(block) => (
                    <ReaderBlock
                      block={block}
                      active={props.active}
                      registerView={props.registerBlockView}
                    />
                  )}
                </Each>
              </View>
              <If when={snapshot().hasMoreBlocks}>
                <Text class="px-6 pb-6 text-body text-muted-foreground">
                  Showing the first part of this item.
                </Text>
              </If>
              <If when={snapshot().blocks.length === 0 && !snapshot().failureCode}>
                <Text class="px-6 pb-6 text-body text-muted-foreground">
                  No text found in this item yet.
                </Text>
              </If>
            </View>
          )}
        </If>
      </Scroll>

      <If when={pendingCount() > 0}>
        <SelectionToolbar
          count={pendingCount()}
          saving={props.saving}
          onSaveSelection={props.onSaveSelection}
          onSaveAgentCitation={props.onSaveAgentCitation}
          onClearSelection={props.onClearSelection}
        />
      </If>
    </View>
  );
}
