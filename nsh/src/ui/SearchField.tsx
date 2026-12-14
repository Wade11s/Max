import { View } from "nsh";
import { Input } from "nsh/base";

export function SearchField(props: {
  value: () => string;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  return (
    <View class="rounded-md border border-input bg-raised px-3 py-1">
      <Input
        testID="sidebar-search-input"
        accessibilityLabel="Quick search"
        value={props.value()}
        placeholder="Search"
        onChange={({ value }) => props.onChange(value)}
        onSubmit={props.onSubmit}
        returnKeyType="done"
        class="h-6 text-sm text-foreground"
      />
    </View>
  );
}
