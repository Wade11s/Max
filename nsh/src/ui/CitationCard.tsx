import { Text } from "nsh";
import type { CitationAnchor } from "../api/types";
import { Button } from "./Button";

export function CitationCard(props: {
  anchor: () => CitationAnchor;
  active?: () => CitationAnchor | null;
  label: string;
  testID: string;
  onActivate: (anchor: CitationAnchor) => void;
}) {
  const selected = () => {
    const active = props.active?.();
    const anchor = props.anchor();
    return !!active &&
      active.blockId === anchor.blockId &&
      active.startRune === anchor.startRune &&
      active.endRune === anchor.endRune;
  };
  return (
    <Button
      variant="ghost"
      size="sm"
      testID={props.testID}
      accessibilityLabel={`${props.label}: ${props.anchor().quote}`}
      selected={selected()}
      onPress={() => props.onActivate(props.anchor())}
      class="w-full items-start justify-start gap-1 border-l-2 border-primary-ink bg-fill-subtle px-3 py-2"
    >
      <Text class="text-left font-serif text-sm leading-relaxed text-foreground">
        {props.anchor().quote}
      </Text>
      <Text class="text-left font-mono text-xs text-muted-foreground">
        {`${props.anchor().blockId} · ${props.anchor().startRune}–${props.anchor().endRune}`}
      </Text>
    </Button>
  );
}
