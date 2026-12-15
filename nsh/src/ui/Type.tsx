import { Text } from "./Text";

// Micro labels are the `text-2xs` step of the my-theme scale. Weight and tracking
// stay here, once, so every section label reads the same; there is no second
// numeric type scale in app code.
const MICRO_STYLE = {
  section: { fontWeight: 600, letterSpacing: 0.44, textTransform: "uppercase" },
  card: { fontWeight: 560, letterSpacing: 0.22, textTransform: "uppercase" },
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
      class={`text-2xs ${props.class ?? ""}`}
      style={style}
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
