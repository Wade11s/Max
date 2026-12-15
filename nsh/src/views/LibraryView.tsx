import type { JSX } from "nsh";
import { View, windowSize } from "nsh";
import { Text } from "../ui/Text";
import type { ItemSummary } from "../api/types";
import { Button } from "nsh-longbridge";
import { ItemList } from "./ItemList";

export function LibraryView(props: {
  items: () => ItemSummary[];
  selectedId: () => string | null;
  relationCounts: () => Record<string, number>;
  hasMore: () => boolean;
  busy: () => boolean;
  controls: JSX.Element;
  headerAccessory?: JSX.Element;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onLoadMore: () => void;
}) {
  return (
    <View testID="library-view" class="min-w-0 flex-1 flex-col bg-canvas">
      <View class="flex-row items-center justify-between gap-3 border-b border-border px-5 py-3">
        <View class="flex-row items-baseline gap-2">
          <Text role="header" class="text-xl font-semibold text-foreground">Library</Text>
          <Text class="text-sm text-muted-foreground">
            {`${props.items().length} items · local Library`}
          </Text>
        </View>
        {props.headerAccessory}
      </View>
      {props.controls}
      <ItemList
        items={props.items}
        selectedId={props.selectedId}
        relationCounts={props.relationCounts}
        onSelect={props.onSelect}
        onOpen={props.onOpen}
        mode={() => windowSize().width < 1120 ? "rows" : "cards"}
      />
      <If when={props.hasMore()}>
        <View class="border-t border-border p-3">
          <Button
            variant="secondary"
            size="sm"
            testID="library-load-more"
            accessibilityLabel="Load more items"
            disabled={props.busy()}
            onPress={props.onLoadMore}
            class="w-full"
          >
            <Text class="text-secondary-foreground">Load more</Text>
          </Button>
        </View>
      </If>
    </View>
  );
}
