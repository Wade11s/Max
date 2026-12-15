import { Scroll, signal, View, type JSX } from "nsh";
import { Text } from "../ui/Text";
import type { InsightsSnapshot, TodayEntry, TodaySnapshot } from "../api/types";
import { Button } from "../ui/Button";
import { WeekStrip } from "../ui/WeekStrip";
import { MicroLabel } from "../ui/Type";

const SOURCE_LABELS: Record<string, string> = {
  continue: "Continue reading",
  shortlist: "Shortlist",
  manual: "Manual",
  planned: "Planned",
  agent: "Recommendation",
  recommendation: "Recommendation",
};

function entryLine(entry: TodayEntry): string {
  const progress = entry.item.progressBps ?? 0;
  const parts = [entry.item.contentType.replaceAll("_", " ")];
  if (progress > 0 && progress < 10000) parts.push(`${Math.round(progress / 100)}% read`);
  if (entry.reason) parts.push(entry.reason);
  if (parts.length === 1) parts.push(SOURCE_LABELS[entry.source] ?? entry.source);
  return parts.join(" · ");
}

function sourceLabel(entry: TodayEntry): string {
  if (entry.item.canonicalUrl === "") return "Local PDF";
  try {
    return new URL(entry.item.canonicalUrl).hostname.replace(/^www\./u, "");
  } catch {
    return entry.item.canonicalUrl;
  }
}

function EntryRow(props: {
  entry: () => TodayEntry;
  index: () => number;
  count: () => number;
  busy: () => boolean;
  reordering: () => boolean;
  onOpen: (itemId: string) => void;
  onMove: (itemId: string, delta: -1 | 1) => void;
  onHide: (itemId: string) => void;
}) {
  const entry = () => props.entry();
  return (
    <View class="flex-row items-start gap-2 border-b border-border px-4 py-3">
      <View class={`mt-1 size-2 rounded-full ${entry().source === "shortlist" ? "bg-primary" : "border border-primary-ink"}`} />
      <Button
        variant="ghost"
        testID={`today-open-${entry().item.id}`}
        accessibilityLabel={entry().item.title}
        onPress={() => props.onOpen(entry().item.id)}
        class="min-w-0 flex-1 items-start justify-start px-1 py-0"
      >
        <Text class="text-left text-sm font-medium leading-snug text-foreground">
          {entry().item.title}
        </Text>
        <Text class="text-left text-xs leading-relaxed text-muted-foreground">
          {`${sourceLabel(entry())} · ${entryLine(entry())}`}
        </Text>
      </Button>
      <If when={props.reordering()}>
        <View class="flex-row gap-1">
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
        </View>
      </If>
      <Button
        variant="ghost"
        size="sm"
        testID={`today-hide-${entry().item.id}`}
        accessibilityLabel={`Hide ${entry().item.title} from Today`}
        disabled={props.busy()}
        onPress={() => props.onHide(entry().item.id)}
      >
        <Text class="text-muted-foreground">Hide</Text>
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
      <View class="mt-1 size-2 rounded-full bg-primary" />
      <Button
        variant="ghost"
        testID={`${props.testIDPrefix}-${entry().item.id}`}
        accessibilityLabel={entry().item.title}
        onPress={() => props.onOpen(entry().item.id)}
        class="min-w-0 flex-1 items-start justify-start px-1 py-0"
      >
        <Text class="text-left text-sm font-medium text-foreground">{entry().item.title}</Text>
        <Text class="text-left text-xs text-muted-foreground">
          {`${sourceLabel(entry())} · ${entryLine(entry())}`}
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
  onReview?: () => void;
}) {
  const reordering = signal(false);
  const continueEntries = (snapshot: TodaySnapshot) =>
    snapshot.entries.filter((entry) => entry.source !== "shortlist");
  const shortlistEntries = (snapshot: TodaySnapshot) =>
    snapshot.entries.filter((entry) => entry.source === "shortlist");
  const renderEntry = (snapshot: () => TodaySnapshot, entry: () => TodayEntry) => (
    <EntryRow
      entry={entry}
      index={() => snapshot().entries.findIndex((candidate) => candidate.item.id === entry().item.id)}
      count={() => snapshot().entries.length}
      busy={props.busy}
      reordering={reordering}
      onOpen={props.onOpen}
      onMove={props.onMove}
      onHide={props.onHide}
    />
  );
  return (
    <View class="min-w-0 flex-1 flex-col bg-canvas">
      <Scroll testID="today-scroll" class="flex-1">
        <View class="w-full flex-col pb-6">
          <View class="gap-2 border-b border-border px-5 py-3">
            <View class="flex-row items-center justify-between gap-3">
              <View class="flex-row items-baseline gap-2">
                <Text role="header" class="text-xl font-semibold text-foreground">Today</Text>
                <If when={props.snapshot()}>
                  <Text testID="today-total" class="text-xs text-muted-foreground">
                    {`${props.snapshot()?.totalMinutes ?? 0} minutes · ${props.snapshot()?.entries.length ?? 0} items`}
                  </Text>
                </If>
              </View>
              <View class="flex-row items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  testID="today-reorder-button"
                  selected={reordering()}
                  onPress={() => reordering.update((value) => !value)}
                >
                  <Text class="text-foreground">Reorder</Text>
                </Button>
                <If when={props.onReview}>
                  <Button variant="ghost" size="sm" testID="today-review-button" onPress={props.onReview}>
                    <Text class="text-foreground">Weekly review</Text>
                  </Button>
                </If>
                {props.headerAccessory}
              </View>
            </View>
            <If when={props.snapshot()?.staleDays}>
              <Text testID="today-stale" class="text-xs text-muted-foreground">
                {`Stale after ${props.snapshot()?.staleDays ?? 0} days.`}
              </Text>
            </If>
            <If when={props.loading()}>
              <Text class="text-sm text-muted-foreground">Loading Today</Text>
            </If>
            <If when={props.error()}>
              <Text testID="today-error" class="text-sm text-destructive">{props.error()}</Text>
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
              <View class="gap-5 pt-3">
                <If when={snapshot().entries.length === 0}>
                  <Text class="px-5 py-6 text-sm text-muted-foreground">
                    Nothing queued for Today. Open an item or shortlist one from the Library.
                  </Text>
                </If>
                <If when={continueEntries(snapshot()).length > 0}>
                  <View>
                    <MicroLabel
                      role="header"
                      label="Continue reading"
                      suffix={` · ${continueEntries(snapshot()).length}`}
                      class="px-5 pb-2 text-muted-foreground"
                    />
                    <Each of={continueEntries(snapshot())} key={(entry) => entry.item.id}>
                      {(entry) => renderEntry(snapshot, entry)}
                    </Each>
                  </View>
                </If>
                <If when={shortlistEntries(snapshot()).length > 0}>
                  <View>
                    <MicroLabel
                      role="header"
                      label="Shortlist"
                      suffix={` · ${shortlistEntries(snapshot()).length} · you set this order`}
                      class="px-5 pb-2 text-muted-foreground"
                    />
                    <Each of={shortlistEntries(snapshot())} key={(entry) => entry.item.id}>
                      {(entry) => renderEntry(snapshot, entry)}
                    </Each>
                  </View>
                </If>
                <If when={snapshot().recommendations.length > 0}>
                  <View class="gap-2 px-4">
                    <Text role="header" class="text-sm font-semibold text-foreground">Recommendations</Text>
                    <MicroLabel
                      role="header"
                      label="Agent · suggested by Agent"
                      suffix={` · ${snapshot().recommendations.length} · separate from your queue`}
                      class="text-primary-ink"
                    />
                    <Each of={snapshot().recommendations} key={(entry) => entry.item.id}>
                      {(entry) => (
                        <View class="gap-2 rounded-lg border border-primary-line bg-panel p-3">
                          <SimpleEntryRow
                            entry={entry}
                            testIDPrefix="today-recommendation"
                            onOpen={props.onOpen}
                            actionLabel="Dismiss"
                            actionTestID={`today-dismiss-${entry().recommendationId ?? ""}`}
                            onAction={props.onDismissRecommendation ? () => props.onDismissRecommendation?.(entry().recommendationId ?? "") : undefined}
                          />
                          <Text class="px-4 text-xs leading-relaxed text-ink-secondary">
                            {`Why: ${entry().reason}`}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>
                <View class="gap-1">
                  <MicroLabel role="header" label="Hidden" class="px-5 text-muted-foreground" />
                  <If when={snapshot().hidden.length > 0} else={<Text class="px-5 text-sm text-muted-foreground">No hidden items.</Text>}>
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
      <View class="flex-row flex-wrap items-center gap-3 border-t border-border px-5 py-2">
        <Text family="mono" class="text-xs text-muted-foreground">⌘F Search</Text>
        <Text family="mono" class="text-xs text-muted-foreground">⌘⇧S Shortlist</Text>
        <Text family="mono" class="text-xs text-muted-foreground">⌘⇧A Archive</Text>
        <Text class="text-xs text-muted-foreground">Today works without an Agent</Text>
      </View>
    </View>
  );
}
