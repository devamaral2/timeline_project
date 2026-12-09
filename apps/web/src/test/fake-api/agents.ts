import type { AgentOptionDto } from "@repo/contracts";
import { agentOptionsSchema } from "@repo/contracts/schemas";
import type { FakeArea } from ".";

/**
 * Área dos perfis de agente (`GET /api/requests/agents`): a API diz quais a pessoa pode escolher. O teste escolhe a lista
 * que a API devolveria para quem está logado (os perfis só do dono vêm só para o dono): `agentsArea(agentsFixture("owner"))`.
 */

const ENTIDADES: AgentOptionDto = { name: "entidades", label: "Entidades" };
const REFEICOES: AgentOptionDto = { name: "refeicoes", label: "Refeições" };
const GERAL: AgentOptionDto = { name: "geral", label: "Geral" };

const OWNER_ONLY: AgentOptionDto[] = [
  { name: "email", label: "E-mail e treinos" },
  { name: "whatsapp", label: "WhatsApp" },
];

/** A lista da API: o dono recebe também os perfis só dele, e ela vem na ordem das telas. */
export function agentsFixture(who: "owner" | "member"): AgentOptionDto[] {
  return who === "owner" ? [ENTIDADES, REFEICOES, ...OWNER_ONLY, GERAL] : [ENTIDADES, REFEICOES, GERAL];
}

export function agentsArea(agents: AgentOptionDto[]): FakeArea {
  return {
    name: "perfis de agente",
    routes: [{ method: "GET", path: "/api/requests/agents", output: agentOptionsSchema, handle: () => ({ status: 200, body: { agents } }) }],
  };
}
