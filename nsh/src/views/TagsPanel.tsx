import { computed, View } from "nsh";
import type { InputRef } from "nsh-longbridge";
import { Text } from "../ui/Text";
import type { Tag, TagAssignment, TagDeleteProposal } from "../api/types";
import type { TagAudit, TagMerge } from "../core/types";
import { Button } from "nsh-longbridge";
import { RowButton } from "../ui/RowButton";
import { MicroLabel } from "../ui/Type";
import { Field } from "../ui/Field";

export type TagsPanelProps = {
  tags: () => Tag[];
  assignments: () => TagAssignment[];
  merges: () => TagMerge[];
  audit: () => TagAudit[];
  onUndoMerge: (merge: TagMerge) => void;
  loading: () => boolean;
  error: () => string | null;
  busy: () => boolean;
  newTagName: () => string;
  onNewTagName: (value: string) => void;
  newTagInputRef: (node: InputRef) => void;
  onAddTag: () => void;
  onRemoveAssignment: (assignment: TagAssignment) => void;
  renameTagId: () => string | null;
  renameValue: () => string;
  onRenameValue: (value: string) => void;
  onStartRename: (tag: Tag) => void;
  onSaveRename: () => void;
  onCancelRename: () => void;
  mergeSourceTagId: () => string | null;
  onStartMerge: (tag: Tag) => void;
  onMergeInto: (target: Tag) => void;
  onCancelMerge: () => void;
  deleteTagId: () => string | null;
  onStartDelete: (tag: Tag) => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  deleteProposals: () => TagDeleteProposal[];
  onConfirmTagDeleteProposal: (proposal: TagDeleteProposal) => void;
};

type TagRowData = {
  tag: Tag;
  assignment: TagAssignment;
};

function TagRow(props: {
  row: () => TagRowData;
  index: () => number;
  busy: () => boolean;
  onRemove: (assignment: TagAssignment) => void;
  onStartRename: (tag: Tag) => void;
  onStartMerge: (tag: Tag) => void;
  onStartDelete: (tag: Tag) => void;
}) {
  const row = () => props.row();
  return (
    <View
      testID={`tag-chip-${props.index()}`}
      class="gap-2 rounded-md border border-border p-3"
    >
      <View class="gap-1">
        <Text class="text-sm font-medium text-foreground">{row().tag.name}</Text>
        <Text class="text-xs text-muted-foreground">
          {row().assignment.origin}
        </Text>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Button
          variant="ghost"
          size="sm"
          testID={`tag-rename-${props.index()}`}
          accessibilityLabel={`Rename tag: ${row().tag.name}`}
          disabled={props.busy()}
          onPress={() => props.onStartRename(row().tag)}
        >
          <Text class="text-foreground">Rename</Text>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          testID={`tag-merge-${props.index()}`}
          accessibilityLabel={`Merge tag: ${row().tag.name} into another tag`}
          disabled={props.busy()}
          onPress={() => props.onStartMerge(row().tag)}
        >
          <Text class="text-foreground">Merge into…</Text>
        </Button>
        <Button
          variant="destructive"
          size="sm"
          testID={`tag-delete-${props.index()}`}
          accessibilityLabel={`Delete tag: ${row().tag.name}`}
          disabled={props.busy()}
          onPress={() => props.onStartDelete(row().tag)}
        >
          <Text class="text-danger">Delete</Text>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          testID={`tag-remove-${props.index()}`}
          accessibilityLabel={`Remove tag: ${row().tag.name} from this item`}
          disabled={props.busy()}
          onPress={() => props.onRemove(row().assignment)}
        >
          <Text class="text-foreground">Remove</Text>
        </Button>
      </View>
    </View>
  );
}

export function TagsPanel(props: TagsPanelProps) {
  const rows = computed<TagRowData[]>(() =>
    props.assignments().flatMap((assignment) => {
      const tag = props.tags().find((candidate) => candidate.id === assignment.tagId);
      return tag ? [{ tag, assignment }] : [];
    }),
  );
  const latestMerge = computed(
    () => props.merges().find((merge) => merge.undoneAtMs === null && merge.supersededAtMs === null) ?? null,
  );
  const renameTag = computed(
    () =>
      props.tags().find((tag) => tag.id === props.renameTagId()) ?? null,
  );
  const mergeSource = computed(
    () =>
      props.tags().find((tag) => tag.id === props.mergeSourceTagId()) ?? null,
  );
  const mergeTargets = computed(() => {
    const source = props.mergeSourceTagId();
    return source
      ? props.tags().filter((tag) => tag.id !== source)
      : [];
  });
  const deleteTag = computed(
    () =>
      props.tags().find((tag) => tag.id === props.deleteTagId()) ?? null,
  );
  const proposalTagName = (proposal: TagDeleteProposal): string =>
    props.tags().find((tag) => tag.id === proposal.tagId)?.name ??
    proposal.tagName;
  return (
    <View testID="tags-panel" class="gap-2 border-t border-border pt-3">
      <Text role="header" class="text-sm font-semibold text-foreground">
        Tags
      </Text>
      <Field
        label="New tag name"
        testID="tag-name-input"
        value={props.newTagName()}
        onChange={props.onNewTagName}
        onSubmit={props.onAddTag}
        inputRef={props.newTagInputRef}
      />
      <View class="flex-row flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          testID="tag-add-button"
          accessibilityLabel="Add tag"
          disabled={props.busy()}
          onPress={props.onAddTag}
        >
          <Text class="text-secondary-foreground">
            {props.busy() ? "Adding…" : "Add tag"}
          </Text>
        </Button>
      </View>
      <If when={props.loading()}>
        <Text class="text-sm text-muted-foreground">Loading tags…</Text>
      </If>
      <If when={props.error()}>
        <Text role="alert" testID="tags-error" class="text-sm text-destructive">
          {props.error()}
        </Text>
      </If>
      <If when={renameTag()}>
        {(tag) => (
          <View testID="tag-rename-editor" class="gap-3 rounded-md border border-border p-3">
            <Text class="text-sm font-medium text-foreground">
              {`Renaming ${tag().name}`}
            </Text>
            <Field
              label="Rename tag to"
              testID="tag-rename-input"
              value={props.renameValue()}
              onChange={props.onRenameValue}
              onSubmit={props.onSaveRename}
              autoFocus
            />
            <View class="flex-row justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                testID="tag-rename-cancel-button"
                accessibilityLabel={`Cancel rename: ${tag().name}`}
                disabled={props.busy()}
                onPress={props.onCancelRename}
              >
                <Text class="text-foreground">Cancel</Text>
              </Button>
              <Button
                variant="default"
                size="sm"
                testID="tag-rename-save-button"
                accessibilityLabel="Save tag name"
                disabled={props.busy()}
                onPress={props.onSaveRename}
              >
                <Text class="text-primary-foreground">
                  {props.busy() ? "Saving…" : "Save name"}
                </Text>
              </Button>
            </View>
          </View>
        )}
      </If>
      <If when={mergeSource()}>
        {(source) => (
          <View testID="tag-merge-editor" class="gap-2 rounded-md border border-border p-3">
            <Text class="text-sm font-medium text-foreground">
              {`Merge ${source().name} into`}
            </Text>
            <If
              when={mergeTargets().length > 0}
              else={
                <Text class="text-sm text-muted-foreground">
                  No other active tag to merge into.
                </Text>
              }
            >
              <Each of={mergeTargets()} key={(tag) => tag.id}>
                {(target, index) => (
                  <RowButton
                    variant="secondary"
                    size="sm"
                    testID={`tag-merge-target-${index()}`}
                    accessibilityLabel={`Merge ${source().name} into ${target().name}`}
                    disabled={props.busy()}
                    onPress={() => props.onMergeInto(target())}
                    class="w-full"
                  >
                    <Text class="text-secondary-foreground">{target().name}</Text>
                  </RowButton>
                )}
              </Each>
            </If>
            <View class="flex-row justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                testID="tag-merge-cancel-button"
                accessibilityLabel={`Cancel merge: ${source().name}`}
                disabled={props.busy()}
                onPress={props.onCancelMerge}
              >
                <Text class="text-foreground">Cancel</Text>
              </Button>
            </View>
          </View>
        )}
      </If>
      <If when={deleteTag()}>
        {(tag) => (
          <View testID="tag-delete-confirm" class="gap-2 rounded-md border border-danger-line bg-danger-tint p-3">
            <Text class="text-sm font-medium text-foreground">
              {`Delete tag ${tag().name}? It will be removed from every item.`}
            </Text>
            <View class="flex-row justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                testID="tag-delete-cancel-button"
                accessibilityLabel={`Cancel delete: ${tag().name}`}
                disabled={props.busy()}
                onPress={props.onCancelDelete}
              >
                <Text class="text-foreground">Cancel</Text>
              </Button>
              <Button
                variant="destructive"
                size="sm"
                testID="tag-delete-confirm-button"
                accessibilityLabel={`Confirm delete tag: ${tag().name}`}
                disabled={props.busy()}
                onPress={props.onConfirmDelete}
              >
                <Text class="text-danger">Delete tag</Text>
              </Button>
            </View>
          </View>
        )}
      </If>
      <If when={props.deleteProposals().length > 0}>
        <View
          testID="tag-delete-proposals"
          class="gap-2 rounded-md border border-border p-3"
        >
          <Text class="text-sm font-medium text-foreground">
            Tag deletion proposals
          </Text>
          <Each of={props.deleteProposals()} key={(proposal) => proposal.id}>
            {(proposal, index) => (
              <View
                testID={`tag-delete-proposal-${index()}`}
                class="gap-1"
              >
                <Text class="text-sm text-foreground">
                  {`Delete tag ${proposalTagName(proposal())}?`}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {proposal().reason}
                </Text>
                <View class="flex-row justify-end">
                  <Button
                    variant="destructive"
                    size="sm"
                    testID={`tag-delete-proposal-confirm-${index()}`}
                    accessibilityLabel={`Confirm deleting tag: ${proposalTagName(proposal())}`}
                    disabled={props.busy()}
                    onPress={() => props.onConfirmTagDeleteProposal(proposal())}
                  >
                    <Text class="text-danger">Confirm delete</Text>
                  </Button>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={latestMerge()}>
        {(merge) => (
          <View testID="tag-merge-status" class="gap-2 rounded-lg border border-primary-line bg-primary-tint p-3">
            <Text class="text-sm font-medium text-foreground">
              {`Merged ${merge().sourceName} into ${merge().targetName}`}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {`${merge().origin} · ${merge().moved} moved · ${merge().duplicate} duplicate`}
            </Text>
            <Button
              variant="ghost"
              size="sm"
              testID={`tag-merge-undo-${merge().id}`}
              accessibilityLabel={`Undo merge of ${merge().sourceName} into ${merge().targetName}`}
              disabled={props.busy()}
              onPress={() => props.onUndoMerge(merge())}
              class="self-start"
            >
              <Text class="text-primary-ink">Undo merge</Text>
            </Button>
          </View>
        )}
      </If>
      <If when={props.audit().length > 0}>
        <View testID="tag-audit" class="gap-2 rounded-lg border border-border bg-panel p-3">
          <MicroLabel role="header" label="Audit" class="text-muted-foreground" />
          <Each of={props.audit().slice(0, 5)} key={(row) => row.id}>
            {(row) => (
              <Text class="text-xs text-muted-foreground">
                {`${row().action} · ${row().origin} · ${row().before || "—"} → ${row().after || "—"}`}
              </Text>
            )}
          </Each>
        </View>
      </If>
      <If
        when={rows().length > 0}
        else={
          <Text class="text-sm text-muted-foreground">
            No tags on this item yet.
          </Text>
        }
      >
        <Each of={rows()} key={(row) => row.assignment.id}>
          {(row, index) => (
            <TagRow
              row={row}
              index={index}
              busy={props.busy}
              onRemove={props.onRemoveAssignment}
              onStartRename={props.onStartRename}
              onStartMerge={props.onStartMerge}
              onStartDelete={props.onStartDelete}
            />
          )}
        </Each>
      </If>
    </View>
  );
}
