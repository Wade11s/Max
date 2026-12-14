import { Scroll, Text, View, type JSX } from "nsh";
import type { InsightsSnapshot, TodayEntry, TodaySnapshot } from "../api/types";
import { Button } from "../ui/Button";
import { WeekStrip } from "../ui/WeekStrip";

const SOURCE_LABELS: Record<string, string> = {
  continue: "Continue reading",
  shortlist: "Shortlist",
  manual: "Manual",
  planned: "Planned",
  agent: "Recommendation",
  recommendation: "Recommendation",
};

function entryLine(entry: TodayEntry): string {
  const parts = [
    SOURCE_LABELS[entry.source] ?? entry.source,
    entry.reason,
  ].filter((part) => part.length > 0);
  const progress = entry.item.progressBps ?? 0;
  if (progress > 0 && progress < 10000) {
    parts.push(`${Math.round(progress / 100)}% read`);
  }
  if (entry.item.readingState) parts.push(entry.item.readingState);
  return parts.join(" · ");
}

function EntryRow(props: {
  entry: () => TodayEntry;
  index: () => number;
  count: () => number;
  busy: () => boolean;
  onOpen: (itemId: string) => void;
  onMove: (itemId: string, delta: -1 | 1) => void;
  onHide: (itemId: string) => void;
}) {
  const entry = () => props.entry();
  return (
    <View class="flex-row items-start gap-2 border-b border-border px-4 py-3">
      <Button
        variant="ghost"
        size="sm"
        testID={`today-move-up-${entry().item.id}`}
        accessibilityLabel={`Move ${entry().item.title} up`}
        disabled={props.busy() || props.index() === 0}
        onPress={() => props.onMove(entry().item.id, -1)}
      >
        <Text class="text-foreground">Move up</Text>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        testID={`today-move-down-${entry().item.id}`}
        accessibilityLabel={`Move ${entry().item.title} down`}
        disabled={props.busy() || props.index() === props.count() - 1}
        onPress={() => props.onMove(entry().item.id, 1)}
      >
        <Text class="text-foreground">Move down</Text>
      </Button>
      <Button
        variant="ghost"
        testID={`today-open-${entry().item.id}`}
        accessibilityLabel={entry().item.title}
        onPress={() => props.onOpen(entry().item.id)}
        class="min-w-0 flex-1 items-start justify-start"
      >
        <Text class="text-left text-sm font-medium text-foreground">
          {entry().item.title}
        </Text>
        <Text class="text-left text-xs text-muted-foreground">
          {entryLine(entry())}
        </Text>
      </Button>
      <Button
        variant="secondary"
        size="sm"
        testID={`today-hide-${entry().item.id}`}
        accessibilityLabel={`Hide ${entry().item.title} from Today`}
        disabled={props.busy()}
        onPress={() => props.onHide(entry().item.id)}
      >
        <Text class="text-secondary-foreground">Hide</Text>
      </Button>
    </View>
  );
}

function SimpleEntryRow(props: {
  entry: () => TodayEntry;
  testIDPrefix: string;
  onOpen: (itemId: string) => void;
  actionLabel?: string;
  onAction?: (itemId: string) => void;
  actionTestID?: string;
}) {
  const entry = () => props.entry();
  return (
    <View class="flex-row items-start gap-2 border-b border-border px-4 py-3">
      <Button
        variant="ghost"
        testID={`${props.testIDPrefix}-${entry().item.id}`}
        accessibilityLabel={entry().item.title}
        onPress={() => props.onOpen(entry().item.id)}
        class="min-w-0 flex-1 items-start justify-start"
      >
        <Text class="text-left text-sm font-medium text-foreground">
          {entry().item.title}
        </Text>
        <Text class="text-left text-xs text-muted-foreground">
          {entryLine(entry())}
        </Text>
      </Button>
      <If when={props.onAction}>
        <Button
          variant="secondary"
          size="sm"
          testID={props.actionTestID}
          accessibilityLabel={`${props.actionLabel} ${entry().item.title}`}
          onPress={() => props.onAction?.(entry().item.id)}
        >
          <Text class="text-secondary-foreground">{props.actionLabel}</Text>
        </Button>
      </If>
    </View>
  );
}

export function TodayView(props: {
  snapshot: () => TodaySnapshot | null;
  insights: () => InsightsSnapshot | null;
  loading: () => boolean;
  error: () => string | null;
  busy: () => boolean;
  headerAccessory?: JSX.Element | null;
  onOpen: (itemId: string) => void;
  onMove: (itemId: string, delta: -1 | 1) => void;
  onHide: (itemId: string) => void;
  onUnhide: (itemId: string) => void;
  onDismissRecommendation?: (recommendationId: string) => void;
}) {
  return (
    <Scroll testID="today-scroll" class="flex-1">
      <View class="mx-auto w-full max-w-3xl flex-col gap-4 py-6">
        <View class="gap-1 px-4">
          <View class="flex-row items-center justify-between gap-3">
            <Text role="header" class="text-xl font-semibold text-foreground">
              Today
            </Text>
            {props.headerAccessory}
          </View>
          <If when={props.snapshot()}>
            {(snapshot) => (
              <View class="gap-1">
                <Text testID="today-total" class="text-sm text-muted-foreground">
                  {`${snapshot().totalMinutes} minutes · ${snapshot().entries.length} items`}
                </Text>
                <If when={snapshot().staleDays > 0}>
                  <Text testID="today-stale" class="text-sm text-muted-foreground">
                    {`Stale after ${snapshot().staleDays} days.`}
                  </Text>
                </If>
              </View>
            )}
          </If>
          <If when={props.loading()}>
            <Text class="text-sm text-muted-foreground">Loading Today</Text>
          </If>
          <If when={props.error()}>
            <Text testID="today-error" class="text-sm text-destructive">
              {props.error()}
            </Text>
          </If>
        </View>
        <If when={props.insights()}>
          {(insights) => (
            <WeekStrip
              saved={insights().weeks[insights().weeks.length - 1]?.saved ?? 0}
              read={insights().weeks[insights().weeks.length - 1]?.read ?? 0}
              skimmed={insights().weeks[insights().weeks.length - 1]?.skimmed ?? 0}
              staleDays={props.snapshot()?.staleDays ?? 0}
            />
          )}
        </If>

        <If when={props.snapshot()}>
          {(snapshot) => (
            <View class="gap-6">
              <If
                when={snapshot().entries.length > 0}
                else={
                  <Text class="px-4 text-sm text-muted-foreground">
                    Nothing queued for Today. Open an item or shortlist one from
                    the Library.
                  </Text>
                }
              >
                <View>
                  <Each
                    of={snapshot().entries}
                    key={(entry) => entry.item.id}
                  >
                    {(entry, index) => (
                      <EntryRow
                        entry={entry}
                        index={index}
                        count={() => snapshot().entries.length}
                        busy={props.busy}
                        onOpen={props.onOpen}
                        onMove={props.onMove}
                        onHide={props.onHide}
                      />
                    )}
                  </Each>
                </View>
              </If>

              <If when={snapshot().recommendations.length > 0}>
                <View class="gap-1">
                  <Text
                    role="header"
                    class="px-4 text-sm font-semibold text-foreground"
                  >
                    Recommendations
                  </Text>
                  <Each
                    of={snapshot().recommendations}
                    key={(entry) => entry.item.id}
                  >
                    {(entry) => (
                      <SimpleEntryRow
                        entry={entry}
                        testIDPrefix="today-recommendation"
                        onOpen={props.onOpen}
                        actionLabel="Dismiss"
                        actionTestID={`today-dismiss-${entry().recommendationId ?? ""}`}
                        onAction={
                          props.onDismissRecommendation
                            ? () =>
                                props.onDismissRecommendation?.(
                                  entry().recommendationId ?? "",
                                )
                            : undefined
                        }
                      />
                    )}
                  </Each>
                </View>
              </If>

              <View class="gap-1">
                <Text
                  role="header"
                  class="px-4 text-sm font-semibold text-foreground"
                >
                  Hidden
                </Text>
                <If
                  when={snapshot().hidden.length > 0}
                  else={
                    <Text class="px-4 text-sm text-muted-foreground">
                      No hidden items.
                    </Text>
                  }
                >
                  <Each of={snapshot().hidden} key={(entry) => entry.item.id}>
                    {(entry) => (
                      <SimpleEntryRow
                        entry={entry}
                        testIDPrefix="today-hidden-open"
                        onOpen={props.onOpen}
                        actionLabel="Unhide"
                        actionTestID={`today-unhide-${entry().item.id}`}
                        onAction={props.onUnhide}
                      />
                    )}
                  </Each>
                </If>
              </View>
            </View>
          )}
        </If>
      </View>
    </Scroll>
  );
}
