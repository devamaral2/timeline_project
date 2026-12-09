import type { AgentProfileName } from "@repo/contracts";
import { agentLabel } from "@/lib/agent-chat/agent-label";

/**
 * O nome do perfil que uma tarefa já guarda, como as telas o escrevem: o mapa de rótulos é o de `lib/agent-chat/agent-label`
 * (o mesmo do turno e do passo). A lista do que a pessoa pode escolher vem da API (`GET /api/requests/agents`).
 */
export function agentProfileLabel(name: AgentProfileName): string {
  return agentLabel(name) ?? name;
}

/** O valor do seletor para "sem agente escolhido": a execução segue o despacho de sempre, que escolhe pelo pedido. */
export const AUTO_AGENT = "auto";

export type AgentChoice = AgentProfileName | typeof AUTO_AGENT;

/** O que o seletor mostra para o agente gravado (ausente é "Escolher pelo pedido"). */
export function agentChoiceOf(agent: AgentProfileName | undefined): AgentChoice {
  return agent ?? AUTO_AGENT;
}

/** O agente que vai no corpo: `undefined` quando a escolha é pelo pedido, para o campo não ir junto. */
export function agentOfChoice(choice: AgentChoice): AgentProfileName | undefined {
  return choice === AUTO_AGENT ? undefined : choice;
}
