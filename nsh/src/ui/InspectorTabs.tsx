import { Tabs, TabsList, TabsTrigger } from "nsh-longbridge";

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
      value={props.value()}
      onChange={({ value }) => {
        const next = TABS.find((tab) => tab.id === value);
        if (next) props.onChange(next.id);
      }}
      class="w-full"
    >
      <TabsList
        variant="line"
        size="sm"
        accessibilityLabel="Inspector sections"
        class="w-full border-b border-border px-4"
      >
        {TABS.map((tab) => (
          <TabsTrigger
            value={tab.id}
            testID={`inspector-tab-${tab.id}`}
            accessibilityLabel={tab.label}
          >
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
