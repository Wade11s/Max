// Set a stored Agent default for an isolated live-check store.
// Bun-only development tool; it never ships with the app.
import { ReaderService } from "../../nsh/src/core/service";

const [dataDir, kind, agent] = process.argv.slice(2);
if (!dataDir || (kind !== "summarize" && kind !== "chat" && kind !== "discover_relations")) {
  throw new Error("usage: set_agent_default.ts <dataDir> <kind> <pi|fx>");
}
if (agent !== "pi" && agent !== "fx") throw new Error("agent must be pi or fx");
const service = new ReaderService();
await service.open(dataDir);
await service.setDefaultAgent({ kind, agentId: agent });
console.log(JSON.stringify({ kind, agent }));
