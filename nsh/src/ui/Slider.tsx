import { Slider as BaseSlider } from "nsh/base";

export function Slider(props: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  onChange?: (value: number) => void;
  onCommit?: (value: number) => void;
}) {
  const commit = (value: number | [number, number]) => {
    if (typeof value === "number") props.onCommit?.(value);
  };
  return (
    <BaseSlider
      value={props.value}
      min={props.min ?? 0}
      max={props.max ?? 100}
      step={props.step ?? 1}
      disabled={props.disabled}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      trackClass="h-6 justify-center"
      indicatorClass="h-1.5 rounded-full bg-hairline-strong"
      rangeClass="rounded-full bg-primary"
      thumbClass="size-4 rounded-full border border-input bg-popover hover:bg-accent focus-visible:border-ring"
      onChange={({ value }) => {
        if (typeof value === "number") props.onChange?.(value);
      }}
      onChangeEnd={({ value }) => commit(value)}
    />
  );
}
