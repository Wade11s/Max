import { Text, View } from "nsh";

export function RelationEvidence(props: {
  relationType: string;
  target: string;
  rationale: string;
  evidence?: string;
  provenance?: string;
  status?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class="gap-2 rounded-lg border border-border bg-raised p-3"
    >
      <View class="flex-row items-start justify-between gap-2">
        <Text class="text-xs font-semibold text-pending">
          {props.relationType.toUpperCase()}
        </Text>
        <If when={props.provenance}>
          <Text class="text-xs text-muted-foreground">{props.provenance}</Text>
        </If>
      </View>
      <Text class="text-sm font-medium text-foreground">{props.target}</Text>
      <If when={props.status}>
        <Text class="text-xs text-muted-foreground">{props.status}</Text>
      </If>
      <Text class="text-sm leading-relaxed text-ink-secondary">{props.rationale}</Text>
      <If when={props.evidence}>
        <View class="border-t border-border pt-2">
          <Text class="font-serif text-sm leading-relaxed text-muted-foreground">
            {props.evidence}
          </Text>
        </View>
      </If>
    </View>
  );
}
