// Seed an isolated store from two corpus fixture URLs for a live Agent run.
// Bun-only development tool; it never ships with the app.
import { ReaderService } from "../../nsh/src/core/service";

const [dataDir, base, ...ids] = process.argv.slice(2);
if (!dataDir || !base || ids.length < 2) {
  throw new Error("usage: seed_corpus_store.ts <dataDir> <base> <id> <id>");
}
const service = new ReaderService();
await service.open(dataDir);
const captured = [];
for (const id of ids) {
  const outcome = await service.captureUrl(`${base}/item/${id}`);
  captured.push({ id: outcome.item.id, title: outcome.item.title, failed: outcome.failed ?? false });
}
console.log(JSON.stringify(captured));
