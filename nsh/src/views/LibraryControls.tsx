import { Scroll, Text, View, type InputRef } from "nsh";
import { Select } from "nsh/base";
import type { ListItemsInput, SavedView, Tag } from "../api/types";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";

const TYPE_ITEMS = [
  { value: "", title: "All types" },
  { value: "blog", title: "Blog" },
  { value: "x_post", title: "X post" },
  { value: "tech_report", title: "Tech report" },
  { value: "paper", title: "Paper" },
];
const STATE_ITEMS = [
  { value: "", title: "All states" },
  { value: "unread", title: "Unread" },
  { value: "reading", title: "Reading" },
  { value: "finished", title: "Finished" },
];
const SORT_ITEMS = [
  { value: "newest", title: "Newest first" },
  { value: "oldest", title: "Oldest first" },
];

export type LibraryControlsProps = {
  filters: () => ListItemsInput;
  savedViews: () => SavedView[];
  tags: () => Tag[];
  viewName: () => string;
  busy: () => boolean;
  error: () => string | null;
  onFilters: (filters: ListItemsInput) => void;
  onViewName: (name: string) => void;
  onSave: () => void;
  onApply: (view: SavedView) => void;
  onPin: (view: SavedView) => void;
  onDelete: (view: SavedView) => void;
  searchInputRef: (node: InputRef) => void;
};

export function LibraryControls(props: LibraryControlsProps) {
  const tagItems = () => {
    const selected = props.filters().tagId ?? "";
    const items = [
      { value: "", title: "All tags", disabled: false },
      ...props.tags().filter((tag) => tag.mergedInto === "").map((tag) => ({ value: tag.id, title: tag.name, disabled: false })),
    ];
    if (selected !== "" && !items.some((item) => item.value === selected)) {
      items.push({ value: selected, title: `Unavailable tag (${selected})`, disabled: true });
    }
    return items;
  };
  return (
    <View testID="library-controls" class="gap-2 border-b border-border bg-card px-3 py-2">
      <View class="w-56">
        <Field
          label="Search"
          value={props.filters().query ?? ""}
          onChange={(value) =>
            props.onFilters({ ...props.filters(), query: value })
          }
          testID="library-search-input"
          inputRef={props.searchInputRef}
          returnKeyType="done"
        />
      </View>
      <Scroll horizontal class="shrink-0">
        <View class="flex-row items-center gap-2">
          <Select
            testID="library-type-filter"
            accessibilityLabel="Content type"
            items={TYPE_ITEMS}
            value={props.filters().contentType ?? ""}
            trigger={<View class="rounded-md border border-border px-3 py-2"><Text class="text-sm text-foreground">{`Type: ${TYPE_ITEMS.find((item) => item.value === (props.filters().contentType ?? ""))?.title ?? "All types"}`}</Text></View>}
            disabled={props.busy()}
            onChange={({ value }) => props.onFilters({ ...props.filters(), contentType: value ?? "" })}
          />
          <Select
            testID="library-state-filter"
            accessibilityLabel="Reading state"
            items={STATE_ITEMS}
            value={props.filters().readingState ?? ""}
            trigger={<View class="rounded-md border border-border px-3 py-2"><Text class="text-sm text-foreground">{`State: ${STATE_ITEMS.find((item) => item.value === (props.filters().readingState ?? ""))?.title ?? "All states"}`}</Text></View>}
            disabled={props.busy()}
            onChange={({ value }) => props.onFilters({ ...props.filters(), readingState: value ?? "" })}
          />
          <Select
            testID="library-tag-filter"
            accessibilityLabel="Tag"
            items={tagItems()}
            value={props.filters().tagId ?? ""}
            trigger={<View class="rounded-md border border-border px-3 py-2"><Text class="text-sm text-foreground">{`Tag: ${tagItems().find((item) => item.value === (props.filters().tagId ?? ""))?.title ?? "All tags"}`}</Text></View>}
            disabled={props.busy()}
            onChange={({ value }) => props.onFilters({ ...props.filters(), tagId: value ?? "" })}
          />
          <Select
            testID="library-sort-filter"
            accessibilityLabel="Library sort"
            items={SORT_ITEMS}
            value={props.filters().sort ?? "newest"}
            trigger={<View class="rounded-md border border-border px-3 py-2"><Text class="text-sm text-foreground">{SORT_ITEMS.find((item) => item.value === (props.filters().sort ?? "newest"))?.title ?? "Newest first"}</Text></View>}
            disabled={props.busy()}
            onChange={({ value }) => props.onFilters({ ...props.filters(), sort: value ?? "newest" })}
          />
          <Button
            variant="ghost"
            size="sm"
            testID="clear-library-filters"
            disabled={props.busy()}
            onPress={() => props.onFilters({ sort: "newest" })}
          >
            <Text class="text-foreground">Clear filters</Text>
          </Button>
        </View>
      </Scroll>
      <If when={props.savedViews().length > 0}>
        <Scroll horizontal testID="saved-views-scroll" class="shrink-0">
          <View class="flex-row items-center gap-1">
            <Each of={props.savedViews()} key={(view) => view.id}>
              {(view) => (
                <View class="flex-row items-center rounded-md border border-border">
                  <Button
                    variant={(props.filters().savedViewId ?? "") === view().id ? "secondary" : "ghost"}
                    size="sm"
                    testID={`apply-saved-view-${view().id}`}
                    accessibilityLabel={`Apply saved view ${view().name}`}
                    disabled={props.busy()}
                    onPress={() => props.onApply(view())}
                  >
                    <Text class="text-foreground">{view().name}</Text>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    testID={`pin-saved-view-${view().id}`}
                    accessibilityLabel={view().pinnedAtMs === null ? `Pin ${view().name}` : `Unpin ${view().name}`}
                    selected={view().pinnedAtMs !== null}
                    disabled={props.busy()}
                    onPress={() => props.onPin(view())}
                  >
                    <Text class="text-foreground">{view().pinnedAtMs === null ? "Pin" : "Unpin"}</Text>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    testID={`delete-saved-view-${view().id}`}
                    accessibilityLabel={`Delete saved view ${view().name}`}
                    disabled={props.busy()}
                    onPress={() => props.onDelete(view())}
                  >
                    <Text class="text-foreground">Delete</Text>
                  </Button>
                </View>
              )}
            </Each>
          </View>
        </Scroll>
      </If>
      <View class="flex-row items-end gap-2">
        <View class="w-56">
          <Field
            label="Saved view name"
            value={props.viewName()}
            onChange={props.onViewName}
            testID="saved-view-name-input"
            returnKeyType="done"
            onSubmit={props.onSave}
          />
        </View>
        <Button
          variant="secondary"
          size="sm"
          testID="save-current-view-button"
          disabled={props.busy() || props.viewName().trim() === ""}
          busy={props.busy()}
          onPress={props.onSave}
        >
          <Text class="text-secondary-foreground">Save current filters</Text>
        </Button>
      </View>
      <If when={props.error()}>
        <Text testID="saved-views-error" class="text-sm text-destructive">{props.error()}</Text>
      </If>
    </View>
  );
}
