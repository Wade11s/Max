import { colorScheme } from "nsh";

// NSH shadows cannot be theme tokens, so the one app shadow lives here, next to
// the token roles it sits on (`popover` surface, `hairline-strong` edge). Dark
// raises the alpha instead of the offset: elevation has to read on a dark ground.
const LIGHT = "0 8px 24px rgba(0,0,0,0.14)";
const DARK = "0 8px 24px rgba(0,0,0,0.44)";

/** The floating-surface shadow for the current appearance. */
export function overlayShadow(): string {
  return colorScheme() === "dark" ? DARK : LIGHT;
}
