import type { AgentRunDto, TaskSituation } from "@repo/contracts";
import { isOpenAgentRun } from "@repo/contracts";

/** As tres escolhas de revisao na linguagem antiga (a da execucao e do assistente), na ordem em que aparecem. A da thread esta em `lib/threads`. */
export const HISTORY_DRAWERS: readonly TaskSituation[] = ["to_review", "bookmarked", "reviewed"];

export const DRAWER_TITLES: Record<TaskSituation, string> = {
  to_review: "Para revisão",
  bookmarked: "Para depois",
  reviewed: "Revisadas",
};

/** As que o worker ainda conduz (fila e rodando): a lista as relê sozinha. */
export const activeRuns = (runs: readonly AgentRunDto[]) => runs.filter((run) => isOpenAgentRun(run.status));
/** As que ja podem ser revistas: as terminadas e a que aguarda resposta (a decisao e da thread, ADR 0046). */
export const finishedRuns = (runs: readonly AgentRunDto[]) => runs.filter((run) => !isOpenAgentRun(run.status));

/** As execucoes que terminaram, repartidas nas gavetas pela situacao de cada uma (a que nao tem vai para Revisadas). */
export function groupByDrawer(runs: readonly AgentRunDto[], situationOf: (run: AgentRunDto) => TaskSituation | null): Record<TaskSituation, AgentRunDto[]> {
  const groups: Record<TaskSituation, AgentRunDto[]> = { to_review: [], bookmarked: [], reviewed: [] };
  for (const run of runs) groups[situationOf(run) ?? "reviewed"].push(run);
  return groups;
}
