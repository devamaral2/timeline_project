/**
 * Um processo de verdade para o teste do claim dos agendamentos: duas conexoes na mesma thread nao disputam o lock como
 * dois processos (a espera do `busy_timeout` e sincrona). O pai manda o caminho do `agents.db` e o instante, e o filho
 * pega tarefas vencidas, uma por vez, ate nao haver mais, e devolve os agentes que pegou.
 */
import { openUpToDateAgentsDatabase } from "../database";
import { AgentsStore } from "../agents-store";

export interface ClaimCommand {
  path: string;
  now: string;
}
export type ClaimReply = { type: "ready" } | { type: "claimed"; agents: string[] } | { type: "failed"; error: string };

const reply = (message: ClaimReply) => process.send?.(message);

process.on("message", async (command: ClaimCommand) => {
  try {
    const database = openUpToDateAgentsDatabase(command.path);
    const store = new AgentsStore(database);
    const now = new Date(command.now);
    const agents: string[] = [];
    for (;;) {
      const claimed = await store.schedules.claimDue({ now, limit: 1, advance: () => new Date(now.getTime() + 3600_000) });
      if (claimed.length === 0) break;
      agents.push(...claimed.map((claim) => claim.schedule.agentId));
    }
    database.close();
    reply({ type: "claimed", agents });
  } catch (error) {
    reply({ type: "failed", error: error instanceof Error ? error.stack ?? error.message : String(error) });
  }
});
reply({ type: "ready" });
