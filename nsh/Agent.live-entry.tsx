import { mount, signal, View } from "nsh";
import { Text } from "./src/ui/Text";
import { Window } from "nsh/desktop";
import { writeFile } from "fs/promises";
import { homedir } from "os";
import { listItems, readerSnapshot, runAgentTask } from "./src/api/reader-core";

const status = signal("starting");
const agent = process.env.MAX_LIVE_AGENT;
const model = process.env.MAX_LIVE_MODEL;
const base = process.env.MAX_LIVE_FIXTURE_BASE;
const dataDir = process.env.MAX_READER_DATA_DIR;

async function run(): Promise<void> {
  if ((agent !== "pi" && agent !== "fx") || !model || !base || !dataDir) {
    throw new Error("MAX_LIVE_AGENT, MAX_LIVE_MODEL, MAX_LIVE_FIXTURE_BASE and MAX_READER_DATA_DIR are required");
  }
  status.set("loading seeded items");
  const items = await listItems();
  const alpha = items.find((item) => item.canonicalUrl === `${base}/alpha.html`);
  const beta = items.find((item) => item.canonicalUrl === `${base}/beta.html`);
  if (!alpha || !beta) throw new Error("seeded fixture items are missing");
  const source = await readerSnapshot(alpha.id);
  const candidate = await readerSnapshot(beta.id);
  status.set(`running ${agent}`);
  const home = process.env.MAX_AGENT_HOME_DIR ?? homedir();
  const outcome = await runAgentTask({
    homeDir: home,
    agentDir: process.env.MAX_AGENT_DIR ?? `${home}/.pi/agent`,
    kind: "discover_relations",
    agentId: agent,
    provider: "magpie",
    modelId: model,
    language: "en",
    idempotencyKey: `discover_relations:live:${agent}:${alpha.id}:${beta.id}`,
    contentId: alpha.id,
    context: {
      title: source.item.title,
      source: source.item.canonicalUrl,
      contentType: source.item.contentType,
      blocks: source.blocks.map((block) => ({
        id: block.id,
        versionId: source.versionId,
        text: block.text,
        startRune: block.startRune,
        page: block.page ?? null,
      })),
      candidates: [{
        contentId: candidate.item.id,
        versionId: candidate.versionId,
        title: candidate.item.title,
        source: candidate.item.canonicalUrl,
        blocks: candidate.blocks.map((block) => ({
          id: block.id,
          versionId: candidate.versionId,
          text: block.text,
          startRune: block.startRune,
          page: block.page ?? null,
        })),
      }],
      tagTargets: [
        { resourceId: source.item.id, title: source.item.title, tags: [] },
        { resourceId: candidate.item.id, title: candidate.item.title, tags: [] },
      ],
    },
  });
  const report = {
    ok: outcome.task.state === "succeeded" && Boolean(outcome.relations?.length),
    agent,
    model,
    task: {
      id: outcome.task.id,
      state: outcome.task.state,
      errorCode: outcome.task.errorCode,
      errorMessage: outcome.task.errorMessage,
    },
    relations: outcome.relations,
    recommendations: outcome.recommendations,
    tagOperations: outcome.tagOperations,
  };
  await writeFile(`${dataDir}/live-result.json`, JSON.stringify(report, null, 2));
  status.set(report.ok ? "passed" : "failed");
}

mount(() => (
  <Window id="main" title="Max Reader live verification" defaultSize={{ width: 800, height: 600 }}>
    <View class="gap-3 p-6">
      <Text>{status()}</Text>
    </View>
  </Window>
));

void run().catch(async (error) => {
  const report = {
    ok: false,
    agent,
    model,
    error: error instanceof Error ? error.message : String(error),
  };
  if (dataDir) await writeFile(`${dataDir}/live-result.json`, JSON.stringify(report, null, 2));
  status.set("failed");
}).finally(() => {
  Window.get("main")?.close();
});
