import { View } from "nsh";
import { Text } from "./Text";
import { Icon, type NavIconName } from "./Icon";
import { RowButton } from "./RowButton";

/** A sidebar destination: glyph, label and an optional count on one shared row. */
export function NavRow(props: {
  label: string;
  icon?: NavIconName;
  testID: string;
  selected: boolean;
  count?: number;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  return (
    <RowButton
      layout="nav"
      size="sm"
      selected={props.selected}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      onPress={props.onPress}
    >
      <View class="w-full flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
          <If when={props.icon} else={<View style={{ width: 14, height: 14 }} />}>
            {(name) => <Icon name={name()} selected={props.selected} />}
          </If>
          <Text
            class={`text-body ${props.selected ? "font-medium text-foreground" : "text-muted-foreground"}`}
          >
            {props.label}
          </Text>
        </View>
        <If when={props.count !== undefined}>
          <Text class="text-sm text-muted-foreground">{props.count}</Text>
        </If>
      </View>
    </RowButton>
  );
}
