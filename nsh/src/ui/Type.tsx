import { Text } from "./Text";

export const TYPE_SCALE = {
  micro: 11,
  small: 12,
  body: 13,
} as const;

const MICRO_STYLE = {
  section: { fontWeight: 600, tracking: 0.44 },
  card: { fontWeight: 560, tracking: 0.22 },
} as const;

export function MicroLabel(props: {
  label: string;
  suffix?: string;
  variant?: keyof typeof MICRO_STYLE;
  class?: string;
  role?: "header";
  testID?: string;
}) {
  const style = MICRO_STYLE[props.variant ?? "section"];
  return (
    <Text
      role={props.role}
      testID={props.testID}
      class={props.class}
      style={{
        fontSize: TYPE_SCALE.micro,
        fontWeight: style.fontWeight,
        letterSpacing: style.tracking,
        textTransform: "uppercase",
      }}
    >
      {props.label}
      <If when={props.suffix !== undefined}>
        <Text style={{ fontWeight: 400, letterSpacing: 0, textTransform: "none" }}>
          {props.suffix}
        </Text>
      </If>
    </Text>
  );
}
