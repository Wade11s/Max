import { computed, View } from "nsh";
import { Text } from "../ui/Text";
import type {
  CitationAnchor,
  ItemSummary,
  Relation,
  RelationCitation,
  RelationType,
} from "../api/types";
import { RELATION_TYPES } from "../api/types";
import { Button } from "nsh-longbridge";
import { RowButton } from "../ui/RowButton";
import { Field } from "../ui/Field";
import { RelationEvidence } from "../ui/RelationEvidence";

export type RelationsPanelProps = {
  relations: () => Relation[];
  citations: () => Record<string, RelationCitation[]>;
  items: () => ItemSummary[];
  currentItemId: () => string | null;
  loading: () => boolean;
  error: () => string | null;
  busy: () => boolean;
  targetId: () => string | null;
  onSelectTarget: (itemId: string) => void;
  relationType: () => RelationType;
  onSelectType: (type: RelationType) => void;
  rationale: () => string;
  onRationale: (value: string) => void;
  evidence: () => string;
  onEvidence: (value: string) => void;
  onSuggest: () => void;
  onFindConnections: () => void;
  discovering: () => boolean;
  onPin: (relation: Relation) => void;
  onDismiss: (relation: Relation) => void;
  onActivate: (anchor: CitationAnchor) => void;
  active: () => CitationAnchor | null;
};

function RelationRow(props: {
  relation: () => Relation;
  index: () => number;
  currentItemId: () => string | null;
  otherTitle: () => string;
  citations: () => RelationCitation[];
  busy: () => boolean;
  onPin: (relation: Relation) => void;
  onDismiss: (relation: Relation) => void;
  onActivate: (anchor: CitationAnchor) => void;
  active: () => CitationAnchor | null;
}) {
  const relation = () => props.relation();
  const outgoing = computed(
    () => relation().fromResourceId === props.currentItemId(),
  );
  const side = computed(() => (outgoing() ? "from" : "to"));
  const ownCitations = computed(() =>
    props.citations().filter((citation) => citation.side === side()),
  );
  return (
    <View
      testID={`relation-row-${props.index()}`}
      class="gap-2 rounded-md border border-border p-3"
    >
      <RelationEvidence
        relationType={relation().relationType}
        target={`${outgoing() ? "→" : "←"} ${props.otherTitle()}`}
        rationale={relation().rationale}
        evidence={relation().evidence}
        provenance={`${outgoing() ? "Outgoing" : "Incoming"} · ${relation().origin}`}
        status={`${relation().relationType} · ${relation().status}`}
      />
      <If when={ownCitations().length > 0}>
        <View class="gap-1">
          <Each
            of={ownCitations()}
            key={(citation, index) =>
              `${citation.blockId}:${citation.startRune}-${citation.endRune}:${index}`
            }
          >
            {(citation, citationIndex) => (
              <RowButton
                variant="ghost"
                size="sm"
                testID={`relation-citation-${props.index()}-${citationIndex()}`}
                accessibilityLabel={`Show relation citation: ${citation().quote}`}
                selected={
                  props.active() !== null &&
                  props.active()?.blockId === citation().blockId &&
                  props.active()?.startRune === citation().startRune &&
                  props.active()?.endRune === citation().endRune
                }
                onPress={() =>
                  props.onActivate({
                    versionId: citation().versionId,
                    blockId: citation().blockId,
                    startRune: citation().startRune,
                    endRune: citation().endRune,
                    quote: citation().quote,
                    page: citation().page,
                  })
                }
                layout="compact"
              >
                <Text class="text-body text-foreground">
                  {citation().quote}
                </Text>
              </RowButton>
            )}
          </Each>
        </View>
      </If>
      <If when={relation().status === "suggested"}>
        <View class="flex-row flex-wrap gap-2">
          <Button
            variant="ghost"
            size="sm"
            testID={`relation-pin-${props.index()}`}
            accessibilityLabel={`Pin relation: ${relation().relationType} ${props.otherTitle()}`}
            disabled={props.busy()}
            onPress={() => props.onPin(relation())}
          >
            <Text class="text-foreground">Pin</Text>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            testID={`relation-dismiss-${props.index()}`}
            accessibilityLabel={`Dismiss relation: ${relation().relationType} ${props.otherTitle()}`}
            disabled={props.busy()}
            onPress={() => props.onDismiss(relation())}
          >
            <Text class="text-foreground">Dismiss</Text>
          </Button>
        </View>
      </If>
    </View>
  );
}

export function RelationsPanel(props: RelationsPanelProps) {
  const targetItems = computed(() =>
    props
      .items()
      .filter((item) => item.id !== props.currentItemId()),
  );
  const titleOf = (itemId: string): string =>
    props.items().find((item) => item.id === itemId)?.title ?? itemId;
  const relationTypes: RelationType[] = [...RELATION_TYPES];
  return (
    <View testID="relations-panel" class="gap-2 border-t border-border pt-3">
      <Text role="header" class="text-body font-semibold text-foreground">
        Relations
      </Text>
      <Button
        variant="default"
        size="sm"
        testID="find-connections-button"
        accessibilityLabel="Find connections"
        loading={props.discovering()}
        disabled={props.busy() || props.discovering()}
        onPress={props.onFindConnections}
      >
        <Text class="text-primary-foreground">
          {props.discovering() ? "Finding connections…" : "Find connections"}
        </Text>
      </Button>
      <If when={props.loading()}>
        <Text class="text-body text-muted-foreground">Loading relations…</Text>
      </If>
      <If when={props.error()}>
        <Text
          role="alert"
          testID="relations-error"
          class="text-body text-destructive"
        >
          {props.error()}
        </Text>
      </If>
      <View testID="relation-form" class="gap-3 rounded-md border border-border p-3">
        <Text class="text-body font-medium text-foreground">Suggest a relation</Text>
        <View class="gap-1.5">
          <Text class="text-body font-medium text-foreground">Target item</Text>
          <If
            when={targetItems().length > 0}
            else={
              <Text class="text-body text-muted-foreground">
                No other library item to relate to.
              </Text>
            }
          >
            <Each of={targetItems()} key={(item) => item.id}>
              {(item, index) => (
                <RowButton
                  variant="ghost"
                  size="sm"
                  testID={`relation-target-${index()}`}
                  accessibilityLabel={`Relation target: ${item().title}`}
                  selected={props.targetId() === item().id}
                  disabled={props.busy()}
                  onPress={() => props.onSelectTarget(item().id)}
                  layout="compact"
                >
                  <Text class="text-foreground">{item().title}</Text>
                </RowButton>
              )}
            </Each>
          </If>
        </View>
        <View class="gap-1.5">
          <Text class="text-body font-medium text-foreground">Relation type</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each of={relationTypes} key={(type) => type}>
              {(type) => (
                <Button
                  variant="ghost"
                  size="sm"
                  testID={`relation-type-${type()}`}
                  accessibilityLabel={`Relation type: ${type()}`}
                  selected={props.relationType() === type()}
                  disabled={props.busy()}
                  onPress={() => props.onSelectType(type())}
                >
                  <Text class="text-foreground">{type()}</Text>
                </Button>
              )}
            </Each>
          </View>
        </View>
        <Field
          label="Relation rationale"
          testID="relation-rationale-input"
          value={props.rationale()}
          onChange={props.onRationale}
          maxLength={2000}
        />
        <Field
          label="Relation evidence"
          testID="relation-evidence-input"
          value={props.evidence()}
          onChange={props.onEvidence}
          multiline
          maxLength={2000}
        />
        <View class="flex-row justify-end gap-2">
          <Button
            variant="default"
            size="sm"
            testID="relation-suggest-button"
            accessibilityLabel="Suggest relation"
            disabled={props.busy()}
            onPress={props.onSuggest}
          >
            <Text class="text-primary-foreground">
              {props.busy() ? "Suggesting…" : "Suggest relation"}
            </Text>
          </Button>
        </View>
      </View>
      <If
        when={props.relations().length > 0}
        else={
          <Text class="text-body text-muted-foreground">
            No relations for this item yet.
          </Text>
        }
      >
        <Each of={props.relations()} key={(relation) => relation.id}>
          {(relation, index) => (
            <RelationRow
              relation={relation}
              index={index}
              currentItemId={props.currentItemId}
              otherTitle={() =>
                titleOf(
                  relation().fromResourceId === props.currentItemId()
                    ? relation().toResourceId
                    : relation().fromResourceId,
                )
              }
              citations={() => props.citations()[relation().id] ?? []}
              busy={props.busy}
              onPin={props.onPin}
              onDismiss={props.onDismiss}
              onActivate={props.onActivate}
              active={props.active}
            />
          )}
        </Each>
      </If>
    </View>
  );
}
