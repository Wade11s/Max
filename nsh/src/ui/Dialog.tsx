import type { JSX } from "nsh";
import { keymap, platform, reduceMotion, View } from "nsh";
import { Text } from "./Text";
import { Dialog as BaseDialog } from "nsh/base";
import { OVERLAY_SHADOW } from "./Shadow";

export function Dialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  testID?: string;
  onClose?: () => void;
  footer: JSX.Element;
  children: JSX.Element;
}) {
  keymap.bind(
    "escape",
    () => {
      if (props.open) props.onOpenChange(false);
    },
    { when: "always" },
  );
  return (
    <BaseDialog
      open={props.open}
      onOpenChange={(e) => props.onOpenChange(e.open)}
      onClose={props.onClose}
      accessibilityLabel={props.title}
      accessibilityDescription={props.description}
      animation={reduceMotion() ? "none" : "fade"}
      testID={props.testID}
      backdropClass={platform.desktop ? "bg-transparent" : "bg-black/40"}
      style={{ boxShadow: OVERLAY_SHADOW }}
      class="m-auto w-[420px] max-w-full gap-4 rounded-xl border border-border bg-popover p-5 text-popover-foreground"
    >
      <View class="gap-1.5">
        <Text role="header" class="text-base font-semibold text-popover-foreground">
          {props.title}
        </Text>
        <If when={props.description}>
          <Text class="text-sm text-muted-foreground">{props.description}</Text>
        </If>
      </View>
      {props.children}
      <View class="flex-row justify-end gap-2">{props.footer}</View>
    </BaseDialog>
  );
}
