import type { Situation } from "./sets";

/**
 * A escolha da conversa para os proximos turnos, uma de tres (os icones Revisada e Guardada embaixo da ultima resposta):
 * `reviewed` (Revisada ligada, o padrao), `bookmarked` (Guardada ligada) ou `to_review` (os dois desligados). Ligar um
 * desliga o outro. Mora nos dados da conversa (`agent_conversations.meta`, ADR 0038) como duas flags: `skipReview` e
 * `bookmarked`; `reviewFlagsOf` converte, e quem grava uma escolha grava as duas.
 */
export type ReviewChoice = Situation;

export function reviewFlagsOf(choice: ReviewChoice): { skipReview: boolean; bookmarked: boolean } {
  return { skipReview: choice === "reviewed", bookmarked: choice === "bookmarked" };
}
