import { split, Text as BaseText, type TextProps } from "nsh";
import { FONT_FAMILY } from "./fonts";

export type AppTextProps = TextProps & {
  family?: keyof typeof FONT_FAMILY;
};

/** App text defaults to Geist. Use family for reader serif or mono. */
export function Text(props: AppTextProps) {
  const [own, rest] = split(props, ["children", "family", "style"]);
  return (
    <BaseText
      {...rest}
      style={[{ fontFamily: FONT_FAMILY[own.family ?? "sans"] }, own.style]}
    >
      {own.children}
    </BaseText>
  );
}
