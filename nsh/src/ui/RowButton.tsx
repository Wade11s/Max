import type { JSX } from "nsh";
import { View } from "nsh";
import { Button, type ButtonVariant, type Size } from "nsh-longbridge";

export function RowButton(props: {
  variant?: ButtonVariant;
  size?: Size;
  selected?: boolean;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  class?: string;
  contentClass?: string;
  children: JSX.Element;
}) {
  return (
    <Button
      variant={props.variant}
      size={props.size}
      selected={props.selected}
      disabled={props.disabled}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      class={props.class}
      style={{ height: "auto" }}
    >
      <View class={props.contentClass ?? "min-w-0 flex-1 whitespace-normal"}>
        {props.children}
      </View>
    </Button>
  );
}
