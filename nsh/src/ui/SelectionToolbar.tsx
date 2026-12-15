import { View } from "nsh";
import { Text } from "./Text";
import { Button } from "nsh-longbridge";
import { overlayShadow } from "./Shadow";

export function SelectionToolbar(props: {
  count: number;
  saving: () => boolean;
  onSaveSelection: () => void;
  onSaveAgentCitation: () => void;
  onClearSelection: () => void;
}) {
  return (
    <View
      testID="selection-toolbar"
      style={{ position: "absolute", bottom: 12, left: 0, right: 0, zIndex: 20 }}
      class="items-center px-4 transition-opacity duration-150 ease-out motion-reduce:transition-none"
    >
      <View
        style={{ boxShadow: overlayShadow() }}
        class="flex-row flex-wrap items-center justify-center gap-2 rounded-lg border border-hairline-strong bg-popover px-3 py-2"
      >
        <Text class="text-body text-foreground">
          {props.count > 1 ? `Selection ready · ${props.count} paragraphs` : "Selection ready"}
        </Text>
        <Button
          variant="ghost"
          size="sm"
          testID="clear-selection-button"
          disabled={props.saving()}
          onPress={props.onClearSelection}
        >
          <Text class="text-foreground">Clear selection</Text>
        </Button>
        <Button
          variant="secondary"
          size="sm"
          testID="save-agent-citation-button"
          disabled={props.saving()}
          onPress={props.onSaveAgentCitation}
        >
          <Text class="text-secondary-foreground">Save as Agent citation</Text>
        </Button>
        <Button
          variant="default"
          size="sm"
          loading={props.saving()}
          disabled={props.saving()}
          testID="save-selection-button"
          onPress={props.onSaveSelection}
        >
          <Text class="text-primary-foreground">Save selection</Text>
        </Button>
      </View>
    </View>
  );
}
