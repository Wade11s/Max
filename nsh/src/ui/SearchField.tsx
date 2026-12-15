import {
  Input,
  InputGroup,
  InputGroupAddon,
} from "nsh-longbridge";
import { Icon } from "./Icon";

export function SearchField(props: {
  value: () => string;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  return (
    <InputGroup size="sm">
      <InputGroupAddon>
        <Icon name="search" />
      </InputGroupAddon>
      <Input
        size="sm"
        testID="sidebar-search-input"
        accessibilityLabel="Quick search"
        value={props.value()}
        placeholder="Search"
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => props.onSubmit()}
        returnKeyType="done"
      />
    </InputGroup>
  );
}
