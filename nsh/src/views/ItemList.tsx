import { computed, Scroll, Text, View } from "nsh";
import type { ItemSummary } from "../api/types";
import { Button } from "../ui/Button";

function itemDate(item: ItemSummary): string {
  return new Date(item.updatedAtMs).toISOString().slice(0, 10);
}

function itemState(item: ItemSummary): string {
  if (item.latestVersionState === "failed" && item.currentVersionId === "") {
    return " · Failed to capture";
  }
  if (item.latestVersionState === "failed") {
    return " · refresh failed";
  }
  const progress = item.progressBps ?? 0;
  if (item.readingState === "finished") {
    return item.completionKind ? ` · finished ${item.completionKind}` : " · finished";
  }
  if (progress > 0 && progress < 10000) {
    return ` · ${Math.round(progress / 100)}% read`;
  }
  return "";
}

function ItemRow(props: {
  item: () => ItemSummary;
  selectedId: () => string | null;
  onSelect: (id: string) => void;
}) {
  const selected = computed(() => props.selectedId() === props.item().id);
  return (
    <Button
      variant="ghost"
      selected={selected()}
      testID={`item-${props.item().id}`}
      accessibilityLabel={props.item().title}
      onPress={() => props.onSelect(props.item().id)}
      class="w-full flex-col items-start justify-center gap-0.5 px-3 py-2"
    >
      <Text
        class={`text-left text-sm leading-snug ${selected() ? "font-medium text-secondary-foreground" : "text-foreground"}`}
      >
        {props.item().title}
      </Text>
      <Text class="text-xs text-muted-foreground">
        {`${props.item().contentType} · ${itemDate(props.item())}${itemState(props.item())}`}
      </Text>
    </Button>
  );
}

export function ItemList(props: {
  items: () => ItemSummary[];
  selectedId: () => string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <Scroll testID="items-scroll" class="flex-1">
      <View class="gap-1 px-2 py-2">
        <If
          when={props.items().length > 0}
          else={
            <Text class="px-2 text-sm text-muted-foreground">
              No items yet. Capture a URL to begin.
            </Text>
          }
        >
          <Each of={props.items()} key={(item) => item.id}>
            {(item) => (
              <ItemRow
                item={item}
                selectedId={props.selectedId}
                onSelect={props.onSelect}
              />
            )}
          </Each>
        </If>
      </View>
    </Scroll>
  );
}
