import type { JSX } from "nsh";
import { View } from "nsh";
import { Button, type ButtonVariant, type Size } from "nsh-longbridge";

/** The app's row shapes. A feature picks one; it does not write row padding,
 * borders or state colors itself. */
export type RowLayout = "row" | "compact" | "card" | "nav" | "inline" | "link" | "citation" | "chip";

// `selected` is a persistent wash plus accent text, not the library's held hover
// fill, so a chosen row still reads as chosen while the pointer rests on another.
const SELECTED = "selected:bg-selected selected:text-foreground";

const LAYOUT: Record<RowLayout, string> = {
  // Reading rows in Today, Inbox, Library and the Notes list: hairline boundary,
  // one shared inset, titles wrap so the row grows past the control height.
  row: `w-full border-b border-border px-4 py-3 ${SELECTED}`,
  // Rows grouped under a section header instead of a hairline (Timeline, citations).
  compact: `w-full px-3 py-2 ${SELECTED}`,
  // The title control inside a decision card: the card owns the selected surface.
  card: "w-full px-0 py-1 selected:bg-transparent",
  // Sidebar destinations: one control height, persistent selection wash.
  nav: `h-7 min-h-0 w-full flex-row justify-start px-2 py-0 ${SELECTED}`,
  // The text column inside a row that already owns its inset and hairline.
  inline: "min-w-0 flex-1 px-1 py-0",
  // A source URL styled as a link, which the guide reserves for external resources.
  link: "self-start px-0",
  // Quoted evidence: a permanent accent leading edge on a subtle fill.
  citation: `w-full border-l-2 border-primary-ink bg-fill-subtle px-3 py-2 ${SELECTED}`,
  // A choice inside a picker or a filter group, inline with its siblings.
  chip: `px-3 py-1 ${SELECTED}`,
};

export function RowButton(props: {
  layout?: RowLayout;
  variant?: ButtonVariant;
  size?: Size;
  selected?: boolean;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  /** Layout only: width, flex, alignment. Never colors, radii, padding or fonts. */
  class?: string;
  contentClass?: string;
  children: JSX.Element;
}) {
  const fixedHeight = props.layout === "nav" || props.layout === "chip";
  return (
    <Button
      variant={props.variant ?? "ghost"}
      size={props.size}
      selected={props.selected}
      disabled={props.disabled}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      class={`${LAYOUT[props.layout ?? "row"]} ${props.class ?? ""}`}
      // Wrapped titles grow a content row, so its height follows the text instead
      // of the control-height seed. `nav` and `chip` keep the size's fixed frame.
      style={fixedHeight ? undefined : { height: "auto" }}
    >
      <View class={props.contentClass ?? "min-w-0 flex-1 whitespace-normal"}>
        {props.children}
      </View>
    </Button>
  );
}
