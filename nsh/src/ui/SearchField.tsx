import { View } from "nsh";
import { Input } from "nsh/base";
import { Icon } from "./Icon";

export function SearchField(props: {
  value: () => string;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  return (
    <View class="flex-row items-center gap-2 rounded-md border border-input bg-raised px-3 py-1">
      <Icon name="search" />
      <Input
        testID="sidebar-search-input"
        accessibilityLabel="Quick search"
        value={props.value()}
        placeholder="Search"
        onChange={({ value }) => props.onChange(value)}
        onSubmit={props.onSubmit}
        returnKeyType="done"
        class="min-w-0 flex-1 h-6 text-sm text-foreground"
      />
    </View>
  );
}
