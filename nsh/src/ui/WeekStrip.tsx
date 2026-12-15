import { View } from "nsh";
import { Text } from "./Text";

export function WeekStrip(props: {
  saved: number;
  read: number;
  skimmed: number;
}) {
  return (
    <View
      testID="today-week-strip"
      class="flex-row flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-4 py-3"
    >
      <Each
        of={[
          { value: props.saved, label: "saved this week" },
          { value: props.read, label: "finished" },
          { value: props.skimmed, label: "skimmed" },
        ]}
        key={(cell) => cell.label}
      >
        {(cell) => (
          <View class="flex-row items-baseline gap-1">
            <Text class="text-sm tabular-nums text-foreground">{cell().value}</Text>
            <Text class="text-sm text-muted-foreground">{cell().label}</Text>
          </View>
        )}
      </Each>
      <Text class="text-sm text-muted-foreground">No streaks</Text>
    </View>
  );
}
