import { Text, View } from "nsh";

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
      <Text class="text-xs font-medium text-muted-foreground">
        {props.label ?? "SELECTED CONTEXT"}
      </Text>
      <Text class="font-serif text-sm leading-relaxed text-ink-secondary">
        {props.quote}
      </Text>
      <If when={props.metadata}>
        <Text class="text-xs text-muted-foreground">{props.metadata}</Text>
      </If>
    </View>
  );
}
