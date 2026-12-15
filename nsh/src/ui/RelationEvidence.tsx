import { View } from "nsh";
import { Text } from "./Text";
import { MicroLabel } from "./Type";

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
        <MicroLabel label={props.relationType} class="text-pending" />
        <If when={props.provenance}>
          <Text class="text-sm text-muted-foreground">{props.provenance}</Text>
        </If>
      </View>
      <Text class="text-body font-medium text-foreground">{props.target}</Text>
      <If when={props.status}>
        <Text class="text-sm text-muted-foreground">{props.status}</Text>
      </If>
      <Text class="text-body leading-relaxed text-ink-secondary">{props.rationale}</Text>
      <If when={props.evidence}>
        <View class="border-t border-border pt-2">
          <Text family="serif" class="text-body leading-relaxed text-muted-foreground">
            {props.evidence}
          </Text>
        </View>
      </If>
    </View>
  );
}
