import type { AgentProfileName, RequestRoute } from "@repo/contracts";

/**
 * O rotulo de cada perfil de agente (spec #321, ADR 0038), o mesmo texto no web e no Android (a fixture
 * `agent-request-text` o confere). O turno antigo da rota `hermes`, sem perfil, segue se lendo como Hermes.
 */
const PROFILE_LABELS: Record<AgentProfileName, string> = {
  entidades: "Entidades",
  refeicoes: "Refeições",
  email: "E-mail e treinos",
  whatsapp: "WhatsApp",
  geral: "Geral",
};

/** O que o rotulo lê de um turno ou de um passo: o perfil (`agent`, texto livre no passo) e a rota. */
export interface AgentLabelSource {
  agent?: string;
  route?: RequestRoute;
}

/**
 * O rotulo do agente que atendeu um turno ou um passo: o do perfil; "Hermes" no turno antigo da rota `hermes` sem perfil;
 * o valor como veio quando o perfil e desconhecido (um perfil novo, ou o agente interno de um passo antigo), para a tela
 * nunca quebrar; e nada no turno que nenhum agente atendeu.
 */
export function agentLabel(agent: string | undefined | null, route?: RequestRoute): string | undefined {
  if (agent) return Object.hasOwn(PROFILE_LABELS, agent) ? PROFILE_LABELS[agent as AgentProfileName] : agent;
  return route === "hermes" ? "Hermes" : undefined;
}

/** Os rotulos dos turnos de uma conversa: cada um uma vez, na ordem em que apareceu. */
export function agentLabelsOf(turns: readonly AgentLabelSource[]): string[] {
  const labels = turns.flatMap((turn) => agentLabel(turn.agent, turn.route) ?? []);
  return [...new Set(labels)];
}
