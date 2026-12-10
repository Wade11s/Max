import type { JSX, ViewRef } from "nsh";
import { Button as BaseButton } from "nsh/base";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "outline" | "danger";
export type ButtonSize = "default" | "sm";

function variantClass(variant: ButtonVariant | undefined): string {
  switch (variant) {
    case "primary":
      return "bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-active";
    case "ghost":
      return "text-muted-foreground hover:bg-accent hover:text-accent-foreground active:bg-secondary";
    case "outline":
      return "border border-input bg-background text-foreground hover:bg-accent hover:text-accent-foreground";
    case "danger":
      return "border border-danger-line text-danger hover:bg-danger-tint";
    default:
      return "border border-input bg-secondary text-secondary-foreground hover:bg-accent hover:text-accent-foreground";
  }
}

function sizeClass(size: ButtonSize | undefined): string {
  return size === "sm"
    ? "min-h-7 px-3 py-1 text-xs"
    : "min-h-8 px-4 py-2 text-sm";
}

export function Button(props: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  expanded?: boolean | null;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  ref?: ViewRef | ((ref: ViewRef) => void);
  class?: string;
  onPress?: () => void;
  children: JSX.Element;
}) {
  return (
    <BaseButton
      ref={props.ref}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      disabled={props.disabled}
      busy={props.busy}
      selected={props.selected}
      expanded={props.expanded}
      onPress={props.onPress}
      class={`items-center justify-center rounded-md border border-transparent font-medium transition-colors duration-100 ease-out motion-reduce:transition-none active:opacity-90 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 selected:bg-secondary selected:text-secondary-foreground ${sizeClass(props.size)} ${variantClass(props.variant)} ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}
