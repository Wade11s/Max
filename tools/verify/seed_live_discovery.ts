// Seed two isolated fixture articles for the live discovery verification.
// Bun-only development tool; it never ships with the app.
import { ReaderService } from "../../nsh/src/core/service";

const [dataDir, base] = process.argv.slice(2);
if (!dataDir || !base) throw new Error("usage: seed_live_discovery.ts <dataDir> <base>");
const service = new ReaderService();
await service.open(dataDir);
for (const name of ["alpha", "beta"]) {
  const outcome = await service.captureUrl(`${base}/${name}.html`);
  if (outcome.failed) throw new Error(`${name} capture failed: ${outcome.item.latestVersionState}`);
  console.log(JSON.stringify({ id: outcome.item.id, title: outcome.item.title }));
}
