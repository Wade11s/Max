import { View } from "nsh";
import { Text } from "./Text";

export function WeekStrip(props: {
  saved: number;
  read: number;
  skimmed: number;
  staleDays: number;
}) {
  return (
    <View
      testID="today-week-strip"
      class="flex-row flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-5 py-3"
    >
      <Text class="text-xs text-muted-foreground">
        {`${props.saved} saved this week`}
      </Text>
      <Text class="text-xs text-muted-foreground">
        {`${props.read} finished`}
      </Text>
      <Text class="text-xs text-muted-foreground">
        {`${props.skimmed} skimmed`}
      </Text>
      <Text class="text-xs text-muted-foreground">
        {props.staleDays > 0 ? `Stale after ${props.staleDays} days` : "No stale threshold"}
      </Text>
      <Text class="text-xs text-muted-foreground">No streaks</Text>
    </View>
  );
}
