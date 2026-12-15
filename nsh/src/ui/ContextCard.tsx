import { View } from "nsh";
import { Text } from "./Text";
import { MicroLabel } from "./Type";

export function ContextCard(props: {
  quote: string;
  metadata?: string;
  label?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID ?? "selected-context-card"}
      class="gap-2 rounded-lg border border-primary-line bg-primary-tint p-3"
    >
      <MicroLabel label={props.label ?? "Selected context"} class="text-muted-foreground" />
      <Text family="serif" class="text-body leading-relaxed text-ink-secondary">
        {props.quote}
      </Text>
      <If when={props.metadata}>
        <Text class="text-sm text-muted-foreground">{props.metadata}</Text>
      </If>
    </View>
  );
}
