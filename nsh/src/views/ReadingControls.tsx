import { effect, signal, Text, View } from "nsh";
import type { ItemSummary, ReaderSnapshot, ReadingCommandInput } from "../api/types";
import { Button } from "../ui/Button";
import { Slider } from "../ui/Slider";

function percent(item: ItemSummary): number {
  return Math.round((item.progressBps ?? 0) / 100);
}

function stateLine(item: ItemSummary): string {
  const state = item.readingState ?? "unread";
  const parts = [state];
  if (item.completionKind) parts.push(item.completionKind);
  parts.push(`${percent(item)}% read`);
  if (item.archivedAtMs != null) parts.push("archived");
  if (item.shortlistedAtMs != null) parts.push("shortlisted");
  if (item.plannedForMs != null) parts.push("planned for today");
  return parts.join(" · ");
}

function startOfTodayMs(): number {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now.getTime();
}

export function ReadingControls(props: {
  snapshot: () => ReaderSnapshot | null;
  busy: () => boolean;
  onCommand: (input: ReadingCommandInput) => void;
}) {
  const progress = signal(0);

  effect(() => {
    progress.set(props.snapshot()?.item.progressBps ?? 0);
  });

  return (
    <If when={props.snapshot()}>
      {(snapshot) => {
        const item = () => snapshot().item;
        const busy = () => props.busy();
        const finished = () => item().readingState === "finished";
        const archived = () => item().archivedAtMs != null;
        const shortlisted = () => item().shortlistedAtMs != null;
        const planned = () => item().plannedForMs != null;
        const send = (input: ReadingCommandInput) => props.onCommand(input);
        return (
          <View
            testID="reading-controls"
            class="gap-2 border-b border-border bg-card px-6 py-3"
          >
            <View class="flex-row flex-wrap items-center gap-2">
              <Text
                testID="reading-state-text"
                class="text-sm font-medium text-foreground"
              >
                {stateLine(item())}
              </Text>
              <Text
                testID="reading-progress-text"
                class="text-sm text-muted-foreground"
              >
                {`Progress ${Math.round(progress() / 100)}%`}
              </Text>
            </View>
            <View class="flex-row items-center gap-3">
              <View class="min-w-0 flex-1">
                <Slider
                  testID="reading-progress-slider"
                  accessibilityLabel="Reading progress"
                  value={progress()}
                  min={0}
                  max={10000}
                  step={250}
                  disabled={busy() || finished()}
                  onChange={(value) => progress.set(value)}
                  onCommit={(value) =>
                    send({ itemId: item().id, action: "progress", progressBps: value })
                  }
                />
              </View>
            </View>
            <View class="flex-row flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                testID="reading-open-button"
                disabled={busy()}
                onPress={() => send({ itemId: item().id, action: "open" })}
              >
                <Text class="text-secondary-foreground">Open</Text>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                testID="reading-finish-read-button"
                accessibilityLabel="Finish and mark read"
                disabled={finished()}
                onPress={() =>
                  send({ itemId: item().id, action: "finish", completionKind: "read" })
                }
              >
                <Text class="text-secondary-foreground">Finish · read</Text>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                testID="reading-finish-skimmed-button"
                accessibilityLabel="Finish and mark skimmed"
                disabled={finished()}
                onPress={() =>
                  send({
                    itemId: item().id,
                    action: "finish",
                    completionKind: "skimmed",
                  })
                }
              >
                <Text class="text-secondary-foreground">Finish · skimmed</Text>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                testID="reading-reopen-button"
                disabled={!finished()}
                onPress={() => send({ itemId: item().id, action: "reopen" })}
              >
                <Text class="text-secondary-foreground">Reopen</Text>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                testID="reading-archive-button"
                onPress={() =>
                  send({ itemId: item().id, action: "archive", archived: !archived() })
                }
              >
                <Text class="text-secondary-foreground">
                  {archived() ? "Unarchive" : "Archive"}
                </Text>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                testID="reading-shortlist-button"
                onPress={() =>
                  send({
                    itemId: item().id,
                    action: "shortlist",
                    shortlisted: !shortlisted(),
                  })
                }
              >
                <Text class="text-secondary-foreground">
                  {shortlisted() ? "Remove from shortlist" : "Shortlist"}
                </Text>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                testID="reading-plan-button"
                onPress={() =>
                  send({
                    itemId: item().id,
                    action: "plan",
                    plannedForMs: planned() ? null : startOfTodayMs(),
                  })
                }
              >
                <Text class="text-secondary-foreground">
                  {planned() ? "Clear plan" : "Plan for today"}
                </Text>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                testID="reading-triage-button"
                accessibilityLabel="Triage done"
                onPress={() => send({ itemId: item().id, action: "triage" })}
              >
                <Text class="text-secondary-foreground">Triage done</Text>
              </Button>
            </View>
          </View>
        );
      }}
    </If>
  );
}
