import { type AgentRole, FALLBACK_ROLE } from "@repo/contracts/agent-runs";
import { isAccepted, type RoutingAnswer } from "./answer";
import type { RoleQuestionName } from "./config";

export type { AgentRole };

/** Quem escolheu o papel: `jev` (as respostas `web` e `code` bastaram) ou `fallback` (na duvida: researcher). */
export type RoleSource = "jev" | "fallback";

export type RoleAnswers = Partial<Record<RoleQuestionName, RoutingAnswer>>;

export interface RoleDecision {
  role: AgentRole;
  source: RoleSource;
}

/** Um `yes` ou um `no` que passa da certeza minima (0,7): so ele vale; um palpite conta como duvida. */
const sure = (answer: RoutingAnswer | undefined, choice: "yes" | "no"): boolean => answer !== undefined && answer.choice === choice && isAccepted(answer);

/**
 * O papel do agente geral pelas respostas de `web` e `code` (ADR 0051), numa funcao pura:
 * - `code` sim e certo: `coder` (ele contem o researcher, entao `web` nao importa);
 * - senao, `web` sim e certo: `researcher`;
 * - `web` e `code` nao, e os dois certos: `organizador`;
 * - qualquer outro caso (palpite, resposta que falta, roteadora fora do ar): `researcher`, com a origem `fallback`.
 *
 * Na duvida e `researcher` porque ele contem o organizador: errar para ele custa so tokens, e errar para o organizador deixa um
 * pedido de pesquisa sem internet.
 */
export function decideRole(answers: RoleAnswers): RoleDecision {
  if (sure(answers.code, "yes")) return { role: "coder", source: "jev" };
  // O `researcher` que o `web` sim escolhe e o mesmo do papel na duvida, mas por outro motivo: um e certeza, o outro e fallback.
  if (sure(answers.web, "yes")) return { role: "researcher", source: "jev" };
  if (sure(answers.web, "no") && sure(answers.code, "no")) return { role: "organizador", source: "jev" };
  return { role: FALLBACK_ROLE, source: "fallback" };
}
