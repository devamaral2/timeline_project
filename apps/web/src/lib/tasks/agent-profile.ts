import type { AgentProfileName } from "@repo/contracts";

/**
 * Os perfis de agente (ADR 0038) como as telas os escrevem. A lista do que a pessoa pode escolher vem da API
 * (`GET /api/requests/agents`, com o rótulo de cada perfil); este mapa só dá o nome ao perfil que uma tarefa já guarda,
 * sem esperar essa resposta.
 */
export const AGENT_PROFILE_LABELS: Record<AgentProfileName, string> = {
  entidades: "Entidades",
  refeicoes: "Refeições",
  email: "E-mail e treinos",
  whatsapp: "WhatsApp",
  geral: "Geral",
};

export function agentProfileLabel(name: AgentProfileName): string {
  return AGENT_PROFILE_LABELS[name];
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
