import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";

/** Um `agents.db` de verdade num arquivo temporario, com o relogio que o teste move: o lease da transcricao vence quando ele manda. */
export function openTempAgentsStore(now: () => Date): { store: AgentsStore; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), "api-agents-"));
  const store = new AgentsStore(openAgentsDatabase(join(dir, "agents.sqlite")), { now, retryDelayMs: () => 0 });
  return {
    store,
    cleanup() {
      store.database.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
