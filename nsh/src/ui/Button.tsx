import type { JSX, ViewRef } from "nsh";
import { Button as BaseButton } from "nsh/base";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "outline";
export type ButtonSize = "default" | "sm";

function variantClass(variant: ButtonVariant | undefined): string {
  switch (variant) {
    case "primary":
      return "bg-primary text-primary-foreground hover:bg-primary/90";
    case "ghost":
      return "text-foreground hover:bg-accent hover:text-accent-foreground";
    case "outline":
      return "border border-border bg-background text-foreground hover:bg-accent hover:text-accent-foreground";
    default:
      return "bg-secondary text-secondary-foreground hover:bg-accent hover:text-accent-foreground";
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
      class={`items-center justify-center rounded-md border border-transparent font-medium transition-colors duration-100 ease-out active:opacity-90 focus-visible:border-ring disabled:opacity-50 selected:bg-secondary selected:text-secondary-foreground ${sizeClass(props.size)} ${variantClass(props.variant)} ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}
