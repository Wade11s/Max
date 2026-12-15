import { computed, Scroll, View } from "nsh";
import { Text } from "../ui/Text";
import type { ItemSummary } from "../api/types";
import { Button } from "nsh-longbridge";
import { RowButton } from "../ui/RowButton";
import { MicroLabel } from "../ui/Type";

function itemDate(item: ItemSummary): string {
  return new Date(item.updatedAtMs).toISOString().slice(0, 10);
}

function itemState(item: ItemSummary): string {
  if (item.latestVersionState === "failed" && item.currentVersionId === "") {
    return "Failed to capture";
  }
  if (item.latestVersionState === "failed") return "Refresh failed";
  const progress = item.progressBps ?? 0;
  if (item.readingState === "finished") {
    return item.completionKind ? `Finished · ${item.completionKind}` : "Finished";
  }
  if (progress > 0 && progress < 10000) {
    return `Reading · ${Math.round(progress / 100)}%`;
  }
  return item.readingState === "reading" ? "Reading" : "Unread";
}

function sourceLabel(item: ItemSummary): string {
  if (item.canonicalUrl === "") return "Local PDF";
  try {
    return new URL(item.canonicalUrl).hostname.replace(/^www\./u, "");
  } catch {
    return item.canonicalUrl;
  }
}

function ItemRow(props: {
  item: () => ItemSummary;
  selectedId: () => string | null;
  onSelect: (id: string) => void;
}) {
  const selected = computed(() => props.selectedId() === props.item().id);
  return (
    <RowButton
      variant="ghost"
      selected={selected()}
      testID={`item-${props.item().id}`}
      accessibilityLabel={props.item().title}
      onPress={() => props.onSelect(props.item().id)}
      class="w-full border-b border-border px-4 py-3"
      contentClass="min-w-0 flex-1 flex-row items-start justify-start gap-2 whitespace-normal"
    >
      <View class={`mt-1 size-2 rounded-full ${selected() ? "bg-primary-ink" : "bg-primary"}`} />
      <View class="min-w-0 flex-1 gap-1">
        <Text class="text-sm font-medium leading-snug text-foreground">
          {props.item().title}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {`${sourceLabel(props.item())} · ${props.item().contentType.replaceAll("_", " ")} · ${itemState(props.item())}`}
        </Text>
        <If when={props.item().latestVersionState === "failed"}>
          <Text class="text-xs text-destructive">
            {props.item().failureMessage || props.item().failureCode || "Extraction failed"}
          </Text>
        </If>
      </View>
      <If when={selected()}>
        <View class="self-stretch w-0.5 bg-primary-ink" />
      </If>
    </RowButton>
  );
}

function ItemCard(props: {
  item: () => ItemSummary;
  selectedId: () => string | null;
  relationCounts: () => Record<string, number>;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const selected = computed(() => props.selectedId() === props.item().id);
  return (
    <View
      class={`min-w-0 flex-1 gap-3 rounded-lg border p-4 ${selected() ? "border-primary-ink bg-selected" : "border-border bg-raised"}`}
    >
      <View class="flex-row items-start justify-between gap-3 border-b border-border pb-2">
        <MicroLabel
          variant="card"
          label={props.item().contentType.replaceAll("_", " ")}
          class="text-muted-foreground"
        />
        <Text class="text-xs text-muted-foreground">{itemState(props.item())}</Text>
      </View>
      <RowButton
        variant="ghost"
        selected={selected()}
        testID={`item-${props.item().id}`}
        accessibilityLabel={props.item().title}
        onPress={() => props.onSelect(props.item().id)}
        class="w-full px-0 py-1 selected:bg-transparent"
      >
        <Text class="text-sm font-semibold leading-snug text-foreground">
          {props.item().title}
        </Text>
      </RowButton>
      <Text class="text-sm leading-relaxed text-ink-secondary">
        {props.item().canonicalUrl || "Stored locally. Open the item to read its extracted text."}
      </Text>
      <If when={props.item().latestVersionState === "failed"}>
        <Text class="text-xs text-destructive">
          {props.item().failureMessage || props.item().failureCode || "Extraction failed"}
        </Text>
      </If>
      <View class="flex-row items-end justify-between gap-2 border-t border-border pt-2">
        <Text class="min-w-0 flex-1 text-xs text-muted-foreground">
          {`${sourceLabel(props.item())} · saved ${itemDate(props.item())}${(props.relationCounts()[props.item().id] ?? 0) > 0 ? ` · ${props.relationCounts()[props.item().id]} ${props.relationCounts()[props.item().id] === 1 ? "relation" : "relations"}` : ""}`}
        </Text>
        <Button
          variant="secondary"
          size="sm"
          testID={`open-item-${props.item().id}`}
          accessibilityLabel={`Read ${props.item().title}`}
          onPress={() => props.onOpen(props.item().id)}
        >
          <Text class="text-secondary-foreground">Read</Text>
        </Button>
      </View>
    </View>
  );
}

export function ItemList(props: {
  items: () => ItemSummary[];
  selectedId: () => string | null;
  relationCounts?: () => Record<string, number>;
  onSelect: (id: string) => void;
  onOpen?: (id: string) => void;
  mode?: () => "rows" | "cards";
  emptyText?: string;
}) {
  const cardRows = computed(() => {
    const rows: ItemSummary[][] = [];
    for (let index = 0; index < props.items().length; index += 2) {
      rows.push(props.items().slice(index, index + 2));
    }
    return rows;
  });
  return (
    <Scroll testID="items-scroll" class="flex-1">
      <If
        when={props.items().length > 0}
        else={
          <Text class="p-5 text-sm text-muted-foreground">
            {props.emptyText ?? "No items yet. Capture a URL to begin."}
          </Text>
        }
      >
        <If when={props.mode?.() === "cards"}>
          <View class="gap-3 p-4">
            <Each of={cardRows()} key={(row) => row.map((item) => item.id).join(":")}>
              {(row) => (
                <View class="flex-row items-stretch gap-3">
                  <Each of={row()} key={(item) => item.id}>
                    {(item) => (
                      <ItemCard
                        item={item}
                        selectedId={props.selectedId}
                        relationCounts={props.relationCounts ?? (() => ({}))}
                        onSelect={props.onSelect}
                        onOpen={props.onOpen ?? props.onSelect}
                      />
                    )}
                  </Each>
                  <If when={row().length === 1}>
                    <View class="min-w-0 flex-1" />
                  </If>
                </View>
              )}
            </Each>
          </View>
        </If>
        <If when={props.mode?.() !== "cards"}>
          <View class="w-full">
            <Each of={props.items()} key={(item) => item.id}>
              {(item) => (
                <ItemRow
                  item={item}
                  selectedId={props.selectedId}
                  onSelect={props.onSelect}
                />
              )}
            </Each>
          </View>
        </If>
      </If>
    </Scroll>
  );
}
