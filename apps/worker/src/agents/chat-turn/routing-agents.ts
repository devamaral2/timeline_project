import { readPersonAgents } from "@repo/domain";
import { SqlitePersonAgentStore } from "@repo/domain/persistence";
import type { RoutingAgent } from "@repo/routing";
import type { SqliteDatabase } from "@repo/sqlite";
import { cleanForModel } from "../sensitive-data/sensitive-data";

/**
 * Os agentes da pessoa que recebem pedidos, como o Roteador e o agente escolhido os leem (spec #509): lidos do `app.db` a
 * cada pedido, na ordem dela, com o texto livre sanitizado de novo antes de ir a um modelo.
 */
export async function readRoutingAgents(appDatabase: SqliteDatabase, userId: string): Promise<RoutingAgent[]> {
  const { agents } = await readPersonAgents(new SqlitePersonAgentStore(appDatabase), userId);
  return agents
    .filter((agent) => agent.kind === "receiver")
    .map((agent) => ({
      id: agent.id,
      name: cleanForModel(agent.name),
      icon: agent.icon,
      // Quem recebe pedidos sempre diz o acesso; sem ele, o menor.
      role: agent.access ?? "organizador",
      how: cleanForModel(agent.how),
      model: agent.model,
      when: cleanForModel(agent.when),
      ...(agent.features ? { features: agent.features } : {}),
      ...(agent.programs ? { programs: agent.programs } : {}),
      ...(agent.skills.length > 0 ? { skills: agent.skills } : {}),
    }));
}
