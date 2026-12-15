import { mount, Scroll, setColorScheme, signal, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button } from "nsh-longbridge";
import { Text } from "./src/ui/Text";
import { MicroLabel } from "./src/ui/Type";
import { Icon, type NavIconName } from "./src/ui/Icon";
import { NavRow } from "./src/ui/NavRow";
import { RowButton, type RowLayout } from "./src/ui/RowButton";
import { Field } from "./src/ui/Field";
import { SearchField } from "./src/ui/SearchField";
import { Dialog } from "./src/ui/Dialog";
import { InspectorTabs, type InspectorTab } from "./src/ui/InspectorTabs";
import { SelectionToolbar } from "./src/ui/SelectionToolbar";
import { CitationCard } from "./src/ui/CitationCard";
import { ContextCard } from "./src/ui/ContextCard";
import { RelationEvidence } from "./src/ui/RelationEvidence";
import { WeekStrip } from "./src/ui/WeekStrip";

// The ui layer on one page: every variant, size and state, in light and dark.
// Run it with `nsh run Gallery.live-entry.tsx` before changing a component.
const VARIANTS = ["default", "secondary", "outline", "ghost", "destructive"] as const;
const SIZES = ["xs", "sm", "md", "lg"] as const;
const LAYOUTS: RowLayout[] = ["row", "compact", "card", "nav", "inline", "chip", "citation"];
const ICONS: NavIconName[] = ["today", "inbox", "timeline", "library", "notes", "tag", "unread", "review", "search"];

function Section(props: { title: string; children: import("nsh").JSX.Element }) {
  return (
    <View class="gap-3 border-b border-border px-4 py-4">
      <MicroLabel role="header" label={props.title} class="text-muted-foreground" />
      {props.children}
    </View>
  );
}

function Gallery() {
  const tab = signal<InspectorTab>("summary");
  const dialogOpen = signal(false);
  const query = signal("");
  const search = signal("");
  const anchor = {
    versionId: "v1",
    blockId: "b1",
    startRune: 12,
    endRune: 48,
    quote: "A saved passage, shown in the reader serif.",
    page: null,
  };
  return (
    <Scroll testID="gallery-scroll" class="flex-1">
      <View class="flex-col bg-canvas">
        <View class="flex-row flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <Text role="header" class="text-xl font-semibold text-foreground">UI gallery</Text>
          <Button variant="outline" size="sm" onPress={() => setColorScheme("light")}><Text>Light</Text></Button>
          <Button variant="outline" size="sm" onPress={() => setColorScheme("dark")}><Text>Dark</Text></Button>
          <Button variant="outline" size="sm" onPress={() => setColorScheme("system")}><Text>System</Text></Button>
        </View>

        <Section title="Buttons · variants × sizes">
          {VARIANTS.map((variant) => (
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="w-24 text-sm text-muted-foreground">{variant}</Text>
              {SIZES.map((size) => (
                <Button variant={variant} size={size}><Text>{size}</Text></Button>
              ))}
              <Button variant={variant} size="sm" selected><Text>selected</Text></Button>
              <Button variant={variant} size="sm" disabled><Text>disabled</Text></Button>
              <Button variant={variant} size="sm" loading><Text>loading</Text></Button>
            </View>
          ))}
        </Section>

        <Section title="Rows · layouts">
          {LAYOUTS.map((layout) => (
            <View class="gap-1">
              <Text class="text-sm text-muted-foreground">{layout}</Text>
              <RowButton layout={layout}><Text class="text-body">Resting row with a wrapped title</Text></RowButton>
              <RowButton layout={layout} selected><Text class="text-body">Selected row</Text></RowButton>
            </View>
          ))}
          <NavRow label="Library" icon="library" count={12} selected testID="gallery-nav" onPress={() => undefined} />
          <NavRow label="Inbox" icon="inbox" count={3} selected={false} testID="gallery-nav-rest" onPress={() => undefined} />
        </Section>

        <Section title="Fields">
          <Field label="URL" value={query()} onChange={query.set} help="The address of the article to capture." />
          <Field label="With error" value="" onChange={() => undefined} error="Enter a valid URL." />
          <Field label="Markdown" value="A note" onChange={() => undefined} multiline />
          <SearchField value={search} onChange={search.set} onSubmit={() => undefined} />
        </Section>

        <Section title="Inspector tabs">
          <InspectorTabs value={tab} onChange={tab.set} />
          <Text class="text-sm text-muted-foreground">{`Current tab: ${tab()}`}</Text>
        </Section>

        <Section title="Cards">
          <ContextCard quote="The passage the citation points at." metadata="Version 3 · b1" />
          <CitationCard anchor={() => anchor} label="Show saved selection" testID="gallery-citation" onActivate={() => undefined} />
          <RelationEvidence
            relationType="supports"
            target="A related item"
            rationale="Why the two items belong together."
            evidence="The quoted evidence."
            provenance="Outgoing · agent"
            status="supports · pinned"
          />
          <WeekStrip saved={12} read={4} skimmed={2} />
        </Section>

        <Section title="Icons and overlays">
          <View class="flex-row items-center gap-3">
            {ICONS.map((name) => <Icon name={name} />)}
          </View>
          <Button variant="default" size="sm" onPress={() => dialogOpen.set(true)}><Text>Open dialog</Text></Button>
          <View style={{ position: "relative", height: 72 }}>
            <SelectionToolbar
              count={2}
              saving={() => false}
              onSaveSelection={() => undefined}
              onSaveAgentCitation={() => undefined}
              onClearSelection={() => undefined}
            />
          </View>
        </Section>
      </View>
      <Dialog
        open={dialogOpen()}
        onOpenChange={dialogOpen.set}
        title="Capture a URL"
        description="The app's one dialog layout."
        footer={
          <>
            <Button variant="ghost" onPress={() => dialogOpen.set(false)}><Text>Cancel</Text></Button>
            <Button variant="default" onPress={() => dialogOpen.set(false)}><Text>Capture URL</Text></Button>
          </>
        }
      >
        <Field label="URL" value={query()} onChange={query.set} />
      </Dialog>
    </Scroll>
  );
}

mount(() => (
  <Window id="main" title="Max Reader UI gallery" defaultSize={{ width: 900, height: 800 }} titleBar={{ style: "hidden", height: 38 }}>
    <Gallery />
  </Window>
));
