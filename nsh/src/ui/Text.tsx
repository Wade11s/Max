import { split, Text as BaseText, token, type TextProps } from "nsh";

const FAMILY_TOKEN = {
  sans: "font-sans",
  serif: "font-serif",
  mono: "font-mono",
} as const;

export type AppTextProps = TextProps & {
  family?: keyof typeof FAMILY_TOKEN;
};

/** App text defaults to the UI stack. Use family for reader serif or mono. */
export function Text(props: AppTextProps) {
  const [own, rest] = split(props, ["children", "family", "style"]);
  return (
    <BaseText
      {...rest}
      style={[{ fontFamily: token(FAMILY_TOKEN[own.family ?? "sans"]) }, own.style]}
    >
      {own.children}
    </BaseText>
  );
}
