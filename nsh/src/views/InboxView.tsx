import type { JSX } from "nsh";
import { View } from "nsh";
import { Text } from "../ui/Text";
import type { ItemSummary } from "../api/types";
import { ItemList } from "./ItemList";

export function InboxView(props: {
  items: () => ItemSummary[];
  selectedId: () => string | null;
  loading: () => boolean;
  error: () => string | null;
  headerAccessory?: JSX.Element;
  onSelect: (id: string) => void;
}) {
  const failed = () => props.items().filter((item) => item.latestVersionState === "failed").length;
  return (
    <View testID="inbox-view" class="min-w-0 flex-1 flex-col bg-canvas">
      <View class="flex-row items-center justify-between gap-3 border-b border-border px-4 py-3">
        <View class="flex-row items-baseline gap-2">
          <Text role="header" class="text-xl font-semibold text-foreground">Inbox</Text>
          <Text class="text-sm text-muted-foreground">
            {`${props.items().length} to triage · ${failed()} failed`}
          </Text>
        </View>
        {props.headerAccessory}
      </View>
      <If when={props.loading()}>
        <Text class="px-4 py-3 text-body text-muted-foreground">Loading Inbox</Text>
      </If>
      <If when={props.error()}>
        <Text role="alert" class="px-4 py-3 text-body text-destructive">{props.error()}</Text>
      </If>
      <ItemList
        items={props.items}
        selectedId={props.selectedId}
        onSelect={props.onSelect}
        mode={() => "rows"}
        emptyText="Inbox is clear. New captures appear here until triaged."
      />
      <View class="flex-row flex-wrap items-center gap-3 border-t border-border px-4 py-2">
        <Text family="mono" class="text-sm text-muted-foreground">⌘F Search</Text>
        <Text family="mono" class="text-sm text-muted-foreground">⌘⇧S Shortlist</Text>
        <Text family="mono" class="text-sm text-muted-foreground">⌘⇧A Archive</Text>
        <Text class="text-sm text-muted-foreground">Failures open first in Details</Text>
      </View>
    </View>
  );
}
