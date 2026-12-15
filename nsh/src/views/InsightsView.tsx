import { computed, Scroll, signal, View } from "nsh";
import { Text } from "../ui/Text";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "nsh-longbridge";
import { Bar, Plot } from "nsh/base/plot";
import type { InsightsSnapshot } from "../api/types";
import { shortDayLabel } from "./date-label";

const AGE_LABELS = [
  "Under a day",
  "1 to 7 days",
  "7 to 30 days",
  "30 to 90 days",
  "Over 90 days",
];

type ChartRow = {
  label: string;
  saved: number;
  read: number;
  skimmed: number;
};

export function InsightsView(props: {
  snapshot: () => InsightsSnapshot | null;
  loading: () => boolean;
  error: () => string | null;
}) {
  const picked = signal<number | null>(null);

  const rows = computed<ChartRow[]>(() =>
    (props.snapshot()?.weeks ?? []).map((week) => ({
      label: shortDayLabel(week.startMs),
      saved: week.saved,
      read: week.read,
      skimmed: week.skimmed,
    })),
  );

  const totals = computed(() => {
    const weeks = props.snapshot()?.weeks ?? [];
    return {
      saved: weeks.reduce((sum, week) => sum + week.saved, 0),
      finished: weeks.reduce((sum, week) => sum + week.read + week.skimmed, 0),
      weeks: weeks.length,
    };
  });

  const pickedText = computed(() => {
    const index = picked();
    const weeks = props.snapshot()?.weeks ?? [];
    if (index === null || !weeks[index]) {
      return "No week picked. Focus the chart and use the arrow keys to pick a week.";
    }
    const week = weeks[index];
    return `Week of ${shortDayLabel(week.startMs)}: saved ${week.saved}, read ${week.read}, skimmed ${week.skimmed}.`;
  });

  return (
    <Scroll testID="insights-scroll" class="flex-1">
      <View class="mx-auto w-full max-w-3xl flex-col gap-5 py-6">
        <View class="gap-1 px-4">
          <Text role="header" class="text-xl font-semibold text-foreground">
            Insights
          </Text>
          <Text class="text-body text-muted-foreground">
            Saved and finished, last 12 weeks
          </Text>
          <If when={props.loading()}>
            <Text class="text-body text-muted-foreground">Loading Insights</Text>
          </If>
          <If when={props.error()}>
            <Text testID="insights-error" class="text-body text-destructive">
              {props.error()}
            </Text>
          </If>
        </View>

        <If when={props.snapshot()}>
          {(snapshot) => (
            <View class="gap-6">
              <View class="gap-2 px-4">
                <Text testID="insights-summary" class="text-body text-foreground">
                  {`You saved ${totals().saved} and finished ${totals().finished} over ${totals().weeks} weeks.`}
                </Text>
                <View class="flex-row gap-4">
                  <Text class="text-sm text-muted-foreground">Saved</Text>
                  <Text class="text-sm text-muted-foreground">Read</Text>
                  <Text class="text-sm text-muted-foreground">Skimmed</Text>
                </View>
                <Plot
                  testID="insights-chart"
                  data={rows()}
                  xScale={{ type: "band" }}
                  accessibilityLabel="Saved, read and skimmed items per week over the last 12 weeks. Focus the chart and use the left and right arrow keys to pick a week; Escape clears the pick."
                  accessibilityValue={{ text: pickedText() }}
                  onHoverChange={({ index }) => picked.set(index)}
                  class="h-64 w-full focus-visible:border-ring"
                  style={{ height: 256 }}
                >
                  <Bar value="saved" stack="flow" class="fill-chart-2" cornerRadii={3} />
                  <Bar value="read" stack="flow" class="fill-chart-1" cornerRadii={3} />
                  <Bar value="skimmed" stack="flow" class="fill-chart-3" cornerRadii={3} />
                </Plot>
                <Text
                  testID="insights-picked"
                  accessibilityLiveRegion="polite"
                  class="text-body text-foreground"
                >
                  {pickedText()}
                </Text>
              </View>

              <View class="gap-2 px-4">
                <Text
                  role="header"
                  class="text-body font-semibold text-foreground"
                >
                  Data table
                </Text>
                <Table
                  testID="insights-weeks-table"
                  accessibilityLabel="Weekly saved, read and skimmed counts"
                >
                  <TableCaption>
                    <Text class="text-sm text-muted-foreground">
                      The same values as the chart, by week.
                    </Text>
                  </TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead>
                        <Text class="text-body font-medium text-foreground">Week of</Text>
                      </TableHead>
                      <TableHead>
                        <Text class="text-right text-body font-medium text-foreground">Saved</Text>
                      </TableHead>
                      <TableHead>
                        <Text class="text-right text-body font-medium text-foreground">Read</Text>
                      </TableHead>
                      <TableHead>
                        <Text class="text-right text-body font-medium text-foreground">Skimmed</Text>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <Each of={snapshot().weeks} key={(week) => week.startMs}>
                      {(week) => (
                        <TableRow>
                          <TableCell>
                            <Text class="text-body text-foreground">
                              {shortDayLabel(week().startMs)}
                            </Text>
                          </TableCell>
                          <TableCell>
                            <Text class="text-right text-body tabular-nums text-foreground">{week().saved}</Text>
                          </TableCell>
                          <TableCell>
                            <Text class="text-right text-body tabular-nums text-foreground">{week().read}</Text>
                          </TableCell>
                          <TableCell>
                            <Text class="text-right text-body tabular-nums text-foreground">{week().skimmed}</Text>
                          </TableCell>
                        </TableRow>
                      )}
                    </Each>
                  </TableBody>
                </Table>
              </View>

              <View class="gap-2 px-4">
                <Text
                  role="header"
                  class="text-body font-semibold text-foreground"
                >
                  Age of unread
                </Text>
                <Each
                  of={snapshot().ages}
                  key={(count, index) => `${AGE_LABELS[index] ?? index}:${count}`}
                >
                  {(count, index) => (
                    <View
                      testID={`insights-age-${index()}`}
                      class="flex-row items-center justify-between border-b border-border py-2"
                    >
                      <Text class="text-body text-foreground">
                        {AGE_LABELS[index()] ?? `Age bucket ${index() + 1}`}
                      </Text>
                      <Text class="text-body text-muted-foreground">{count()}</Text>
                    </View>
                  )}
                </Each>
                <Table
                  testID="insights-ages-table"
                  accessibilityLabel="Unread items by age"
                >
                  <TableHeader>
                    <TableRow>
                      <TableHead>
                        <Text class="text-body font-medium text-foreground">Age</Text>
                      </TableHead>
                      <TableHead>
                        <Text class="text-right text-body font-medium text-foreground">Unread</Text>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <Each
                      of={snapshot().ages}
                      key={(count, index) => `age:${index}`}
                    >
                      {(count, index) => (
                        <TableRow>
                          <TableCell>
                            <Text class="text-body text-foreground">
                              {AGE_LABELS[index()] ?? `Age bucket ${index() + 1}`}
                            </Text>
                          </TableCell>
                          <TableCell>
                            <Text class="text-right text-body tabular-nums text-foreground">{count()}</Text>
                          </TableCell>
                        </TableRow>
                      )}
                    </Each>
                  </TableBody>
                </Table>
              </View>
            </View>
          )}
        </If>
      </View>
    </Scroll>
  );
}
