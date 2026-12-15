import { Text } from "./Text";
import { Tab, Tabs } from "nsh/base";

export type InspectorTab = "summary" | "chat" | "relations" | "notes" | "tags";

const TABS: { id: InspectorTab; label: string }[] = [
  { id: "summary", label: "Summary" },
  { id: "chat", label: "Chat" },
  { id: "relations", label: "Relations" },
  { id: "notes", label: "Notes" },
  { id: "tags", label: "Tags" },
];

export function InspectorTabs(props: {
  value: () => InspectorTab;
  onChange: (tab: InspectorTab) => void;
}) {
  return (
    <Tabs
      testID="inspector-tabs"
      accessibilityLabel="Inspector sections"
      orientation="horizontal"
      indicatorClass="bottom-0 h-0.5 bg-primary-ink"
      class="w-full flex-row items-center border-b border-border"
    >
      {TABS.map((tab) => (
        <Tab
          testID={`inspector-tab-${tab.id}`}
          accessibilityLabel={tab.label}
          selected={props.value() === tab.id}
          onPress={() => props.onChange(tab.id)}
          class="px-2 py-2 transition-colors duration-100 ease-out motion-reduce:transition-none"
        >
          <Text
            class={`text-sm ${props.value() === tab.id ? "font-medium text-foreground" : "text-muted-foreground"}`}
          >
            {tab.label}
          </Text>
        </Tab>
      ))}
    </Tabs>
  );
}
