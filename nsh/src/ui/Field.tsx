import {
  Field as LibraryField,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  Textarea,
  type InputRef,
} from "nsh-longbridge";
import { Text } from "./Text";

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
  return (
    <LibraryField invalid={!!props.error}>
      <If when={!props.hideLabel}>
        <FieldLabel>
          <Text>{props.label}</Text>
        </FieldLabel>
      </If>
      <If
        when={props.multiline}
        else={
          <Input
            ref={props.inputRef}
            testID={props.testID}
            value={props.value}
            placeholder={props.placeholder}
            size="sm"
            accessibilityLabel={props.label}
            onChange={({ value }) => props.onChange(value)}
            onSubmit={() => props.onSubmit?.()}
            keyboardType={props.keyboardType}
            returnKeyType={props.returnKeyType}
            autoFocus={props.autoFocus}
            maxLength={props.maxLength}
          />
        }
      >
        <Textarea
          ref={(node) => props.inputRef?.(node)}
          testID={props.testID}
          value={props.value}
          placeholder={props.placeholder}
          size="sm"
          class="min-h-24"
          accessibilityLabel={props.label}
          onChange={({ value }) => props.onChange(value)}
          onSubmit={() => props.onSubmit?.()}
          autoFocus={props.autoFocus}
          maxLength={props.maxLength}
        />
      </If>
      <If when={props.error} else={props.help ? <FieldDescription>{props.help}</FieldDescription> : null}>
        <FieldError>{props.error}</FieldError>
      </If>
    </LibraryField>
  );
}
