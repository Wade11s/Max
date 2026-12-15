import type { InputRef, ViewRef } from "nsh";
import { signal, View } from "nsh";
import { Text } from "./Text";
import { Input } from "nsh/base";

export function Field(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  help?: string;
  hideLabel?: boolean;
  placeholder?: string;
  testID?: string;
  keyboardType?: "default" | "decimal-pad" | "email-address" | "url";
  returnKeyType?: "next" | "done";
  multiline?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  onSubmit?: () => void;
  inputRef?: (node: InputRef) => void;
}) {
  const line = signal<ViewRef>();
  const message = () => props.error ?? props.help;
  return (
    <View class="gap-1.5">
      <If when={!props.hideLabel}>
        <Text class="text-sm font-medium text-foreground">{props.label}</Text>
      </If>
      <Input
        ref={props.inputRef}
        testID={props.testID}
        value={props.value}
        placeholder={props.placeholder}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => props.onSubmit?.()}
        accessibilityLabel={props.label}
        accessibilityState={{ invalid: !!props.error }}
        accessibilityDescribedBy={message() ? line() ?? null : null}
        keyboardType={props.keyboardType}
        returnKeyType={props.returnKeyType}
        multiline={props.multiline}
        autoFocus={props.autoFocus}
        maxLength={props.maxLength}
        class={`${props.multiline ? "min-h-24 py-2" : "h-8"} rounded-md border px-3 text-sm text-foreground ${
          props.error ? "border-destructive" : "border-input focus-visible:border-ring"
        }`}
      />
      <If when={message()}>
        <Text
          ref={line}
          class={`text-xs ${props.error ? "text-destructive" : "text-muted-foreground"}`}
        >
          {message()}
        </Text>
      </If>
    </View>
  );
}
