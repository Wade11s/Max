import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { Shell } from "./src/shell";
import {
  completeRelationsTask,
  startTask,
  submitTask,
  type RunAgentTaskInput,
} from "./src/api/reader-core";
import type { AgentRunOutcome } from "./src/agent/runner";
import type { AgentTagOperation } from "./src/core/types";

const QUOTE = "citation target";

function rangeIn(
  block: { text: string; startRune: number },
  quote: string,
): { startRune: number; endRune: number } {
  const index = block.text.indexOf(quote);
  if (index < 0) throw new Error(`the prompt block lacks "${quote}"`);
  const startRune = block.startRune + [...block.text.slice(0, index)].length;
  return { startRune, endRune: startRune + [...quote].length };
}

const runFakeDiscovery = async (
  input: RunAgentTaskInput,
): Promise<AgentRunOutcome> => {
  if (input.kind !== "discover_relations") {
    throw new Error(`the deterministic runner answers only discovery, not ${input.kind}`);
  }
  const source = input.context.tagTargets?.[0];
  const candidate = input.context.candidates?.[0];
  const sourceBlock = input.context.blocks[0];
  const candidateBlock = candidate?.blocks[0];
  if (!source || !candidate || !sourceBlock || !candidateBlock) {
    throw new Error("the discovery prompt lacks a source, candidate, or block");
  }
  const submitted = await submitTask({
    kind: "discover_relations",
    agentId: input.agentId,
    provider: input.provider,
    modelId: input.modelId,
    language: input.language,
    idempotencyKey: input.idempotencyKey,
    contentId: input.contentId,
  });
  if (!submitted.created && submitted.task.state !== "queued") {
    return { task: submitted.task, created: false, ran: false };
  }
  await startTask({ taskId: submitted.task.id });
  const tagOperations: AgentTagOperation[] = [];
  const oldest = source.tags[source.tags.length - 1];
  if (oldest !== undefined) {
    tagOperations.push({
      kind: "delete-proposal",
      name: oldest,
      reason: `low value: ${oldest}`,
    });
  }
  const outcome = await completeRelationsTask({
    taskId: submitted.task.id,
    proposals: [
      {
        targetId: candidate.contentId,
        relationType: "related",
        rationale: `Prompt tags: ${source.tags.join(", ") || "none"}`,
        fromVersionId: sourceBlock.versionId,
        toVersionId: candidateBlock.versionId,
        citations: [
          {
            side: "from",
            versionId: sourceBlock.versionId,
            blockId: sourceBlock.id,
            quote: QUOTE,
            ...rangeIn(sourceBlock, QUOTE),
            page: sourceBlock.page,
          },
          {
            side: "to",
            versionId: candidateBlock.versionId,
            blockId: candidateBlock.id,
            quote: QUOTE,
            ...rangeIn(candidateBlock, QUOTE),
            page: candidateBlock.page,
          },
        ],
      },
    ],
    recommendations: [
      {
        targetId: candidate.contentId,
        reason: `Read ${candidate.title} after ${source.tags.join(", ") || "no tags"}`,
      },
    ],
    tagOperations,
  });
  return {
    task: outcome.task,
    created: submitted.created,
    ran: true,
    relations: outcome.relations,
    recommendations: outcome.recommendations,
    tagOperations: outcome.tagOperations,
  };
};

mount(() => (
  <Window id="main" title="Max Reader" defaultSize={{ width: 1440, height: 900 }}>
    <Shell runAgentTask={runFakeDiscovery} />
  </Window>
));
