import type { TaskSituation } from "@repo/contracts";

/**
 * As três opções do seletor de situação do detalhe da execução (spec 364, #372), na linguagem da rota
 * `PUT /api/agent-runs/{id}/situation`, na ordem em que aparecem, e o nome de cada uma. Para revisar espera revisão na thread
 * (Aguardando revisão), Reservadas a reserva (Reservados) e Revisadas a deixa sem situação (Recentes; a rotina volta a Rotinas):
 * a thread Finalizada também se lê como Revisadas, e escolher o que já está não grava nada. Sem dependências: o gerador dos
 * fixtures do Android lê este arquivo.
 */
export const RUN_SITUATION_OPTIONS: readonly TaskSituation[] = ["to_review", "bookmarked", "reviewed"];

export const RUN_SITUATION_NAMES: Record<TaskSituation, string> = {
  to_review: "Para revisar",
  bookmarked: "Reservadas",
  reviewed: "Revisadas",
};
