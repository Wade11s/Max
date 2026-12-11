// Validate converted LibraryStateV1 output through the real TypeScript store.
// Bun-only development tool; it never ships with the app.
//
//   bun tools/migration/validate_generations.ts <dir> [<dir> ...]
//   bun tools/migration/validate_generations.ts --rollback <dir>
//
// Prints one JSON object per directory and exits 1 when any directory fails.
import { cp, mkdir, readFile, truncate, writeFile } from "fs/promises";
import { join } from "node:path";
import { GenerationStore } from "../../nsh/src/core/store";

async function validate(dir: string) {
  const store = new GenerationStore(dir);
  await store.open();
  const state = store.state;
  return {
    dir,
    ok: true,
    generation: state.generation,
    openInfo: store.openInfo,
    counts: {
      items: state.items.length,
      versions: state.versions.length,
      blocks: state.blocks.length,
      passages: state.passages.length,
      agentCitations: state.agentCitations.length,
      readingEvents: state.readingEvents.length,
      notes: state.notes.length,
      noteRevisions: state.noteRevisions.length,
      noteLinks: state.noteLinks.length,
      tags: state.tags.length,
      relations: state.relations.length,
      agentTasks: state.agentTasks.length,
      readingRecommendations: (state.readingRecommendations ?? []).length,
      tagDeleteProposals: (state.tagDeleteProposals ?? []).length,
      savedViews: state.savedViews.length,
    },
  };
}

// Copies the newest generation, truncates it, and points current.json at it.
// Opening must recover to the highest still-valid generation and rewrite the
// pointer, which is the rollback proof for an interrupted upgrade.
async function rollback(dir: string) {
  const store = new GenerationStore(dir);
  await store.open();
  const current = store.state.generation;
  const next = current + 1;
  const source = join(dir, "generations", String(current).padStart(8, "0"), "state.json");
  const targetDir = join(dir, "generations", String(next).padStart(8, "0"));
  await mkdir(targetDir, { recursive: true });
  const target = join(targetDir, "state.json");
  await cp(source, target);
  await truncate(target, 128);
  await writeFile(join(dir, "current.json"), JSON.stringify({ schemaVersion: 1, generation: next }));
  const reopened = new GenerationStore(dir);
  await reopened.open();
  const pointer = JSON.parse(await readFile(join(dir, "current.json"), "utf8"));
  return {
    dir,
    ok:
      reopened.openInfo.mode === "recovered" &&
      reopened.state.generation === current &&
      pointer.generation === current,
    interruptedGeneration: next,
    recoveredGeneration: reopened.state.generation,
    openInfo: reopened.openInfo,
    pointer,
  };
}

const args = process.argv.slice(2);
const rollbackMode = args[0] === "--rollback";
const dirs = rollbackMode ? args.slice(1) : args;
if (dirs.length === 0) {
  console.error("usage: bun tools/migration/validate_generations.ts [--rollback] <dir>...");
  process.exit(2);
}

let failed = false;
for (const dir of dirs) {
  try {
    const result = rollbackMode ? await rollback(dir) : await validate(dir);
    if (!result.ok) failed = true;
    console.log(JSON.stringify(result));
  } catch (error) {
    failed = true;
    console.log(JSON.stringify({ dir, ok: false, error: String(error) }));
  }
}
if (failed) process.exit(1);
