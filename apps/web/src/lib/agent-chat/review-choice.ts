import type { RequestDto, TaskSituation } from "@repo/contracts";

/**
 * A escolha da conversa de chat para os proximos turnos (ADR 0026), uma de tres que se excluem: `reviewed` (Revisada,
 * o padrao), `bookmarked` (Guardada) ou `to_review` (os dois desligados). A API guarda as duas flags (`skipReview`, que
 * ausente vale ligada, e `bookmarked`); Guardada ligada vence. `undefined` quando o pedido nao e uma conversa.
 */
export function reviewChoiceOf(request: Pick<RequestDto, "kind" | "skipReview" | "bookmarked">): TaskSituation | undefined {
  if (request.kind !== "chat") return undefined;
  if (request.bookmarked === true) return "bookmarked";
  return request.skipReview !== false ? "reviewed" : "to_review";
}

/** O que um toque num dos dois icones faz: ligar o que estava desligado, ou desligar o que estava ligado (os dois ficam desligados). */
export function toggledReviewChoice(current: TaskSituation, tapped: "reviewed" | "bookmarked"): TaskSituation {
  return current === tapped ? "to_review" : tapped;
}
