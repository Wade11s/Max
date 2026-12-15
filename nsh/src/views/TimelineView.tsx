import { Scroll, View } from "nsh";
import { Text } from "../ui/Text";
import type { ItemSummary, TimelineSnapshot } from "../api/types";
import { Button } from "nsh-longbridge";
import { RowButton } from "../ui/RowButton";
import { dayLabel } from "./date-label";

export type TimelineMode = "acquisition" | "completion";

function ItemButton(props: {
  item: () => ItemSummary;
  testID?: string;
  testIDPrefix?: string;
  line: string;
  onOpen: (itemId: string) => void;
}) {
  const item = () => props.item();
  return (
    <RowButton
      variant="ghost"
      testID={props.testID ?? `${props.testIDPrefix ?? "timeline-item"}-${item().id}`}
      accessibilityLabel={item().title}
      onPress={() => props.onOpen(item().id)}
      layout="compact"
    >
      <Text class="text-body text-foreground">{item().title}</Text>
      <Text class="text-sm text-muted-foreground">{props.line}</Text>
    </RowButton>
  );
}

export function TimelineView(props: {
  snapshot: () => TimelineSnapshot | null;
  mode: () => TimelineMode;
  loading: () => boolean;
  error: () => string | null;
  onModeChange: (mode: TimelineMode) => void;
  onLoadMore: () => void;
  onOpen: (itemId: string) => void;
}) {
  return (
    <Scroll testID="timeline-scroll" class="flex-1">
      <View class="mx-auto w-full max-w-3xl flex-col gap-4 py-6">
        <View class="gap-3 px-4">
          <Text role="header" class="text-xl font-semibold text-foreground">
            Timeline
          </Text>
          <View class="flex-row gap-2">
            <Button
              variant="secondary"
              size="sm"
              testID="timeline-acquisition-button"
              selected={props.mode() === "acquisition"}
              disabled={props.loading()}
              onPress={() => props.onModeChange("acquisition")}
            >
              <Text class="text-secondary-foreground">Acquisition</Text>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              testID="timeline-completion-button"
              selected={props.mode() === "completion"}
              disabled={props.loading()}
              onPress={() => props.onModeChange("completion")}
            >
              <Text class="text-secondary-foreground">Completion</Text>
            </Button>
          </View>
          <If when={props.loading()}>
            <Text class="text-body text-muted-foreground">Loading Timeline</Text>
          </If>
          <If when={props.error()}>
            <Text testID="timeline-error" class="text-body text-destructive">
              {props.error()}
            </Text>
          </If>
        </View>

        <If when={props.snapshot()}>
          {(snapshot) => (
            <View class="gap-4">
              <Text
                testID="timeline-range"
                class="px-4 text-body text-muted-foreground"
              >
                {`${dayLabel(snapshot().fromMs)} to ${dayLabel(snapshot().toMs)}`}
              </Text>

              <If when={props.mode() === "acquisition"}>
                <View class="gap-5">
                  <If
                    when={snapshot().weeks.length > 0}
                    else={
                      <Text class="px-4 text-body text-muted-foreground">
                        No captures in this window.
                      </Text>
                    }
                  >
                    <Each of={snapshot().weeks} key={(week) => week.startMs}>
                      {(week) => (
                        <View class="gap-1">
                          <Text class="px-4 text-body font-semibold text-foreground">
                            {`Week of ${dayLabel(week().startMs)} · saved ${week().saved} · remaining ${week().remaining}`}
                          </Text>
                          <Each of={week().days} key={(day) => day.dayMs}>
                            {(day) => (
                              <View class="gap-0.5 px-2">
                                <Text class="px-2 text-sm font-medium text-muted-foreground">
                                  {`${dayLabel(day().dayMs)} · saved ${day().saved} · remaining ${day().remaining}`}
                                </Text>
                                <Each
                                  of={day().entries}
                                  key={(item) => item.id}
                                >
                                  {(item) => (
                                    <ItemButton
                                      item={item}
                                      testIDPrefix="timeline-item"
                                      line={`${item().contentType} · ${dayLabel(item().acquiredAtMs ?? item().updatedAtMs)}`}
                                      onOpen={props.onOpen}
                                    />
                                  )}
                                </Each>
                              </View>
                            )}
                          </Each>
                        </View>
                      )}
                    </Each>
                  </If>
                </View>
              </If>

              <If when={props.mode() === "completion"}>
                <View class="gap-4">
                  <If
                    when={snapshot().history.length > 0}
                    else={
                      <Text class="px-4 text-body text-muted-foreground">
                        No completions yet.
                      </Text>
                    }
                  >
                    <Each
                      of={snapshot().history}
                      key={(row, index) =>
                        `${row.item.id}:${row.atMs}:${row.completion}:${index}`
                      }
                    >
                      {(row, index) => (
                        <View class="px-2">
                          <ItemButton
                            item={() => row().item}
                            testID={`timeline-history-${index()}`}
                            line={`${row().completion} · ${dayLabel(row().atMs)}`}
                            onOpen={props.onOpen}
                          />
                        </View>
                      )}
                    </Each>
                  </If>
                  <If when={snapshot().nextCursor}>
                    <View class="px-4">
                      <Button
                        variant="secondary"
                        size="sm"
                        testID="timeline-load-more-button"
                        disabled={props.loading()}
                        onPress={props.onLoadMore}
                      >
                        <Text class="text-secondary-foreground">Load more</Text>
                      </Button>
                    </View>
                  </If>
                </View>
              </If>
            </View>
          )}
        </If>
      </View>
    </Scroll>
  );
}
