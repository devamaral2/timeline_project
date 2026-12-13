import type { AgentRunDto, TaskSituation } from "@repo/contracts";
import { isOpenAgentRun } from "@repo/contracts";

/** As que o worker ainda conduz (fila e rodando, `isOpenAgentRun`): a lista as relê sozinha. */
export const openRuns = (runs: readonly AgentRunDto[]) => runs.filter((run) => isOpenAgentRun(run.status));
/** As que o worker largou e ja podem ser revistas: as terminadas e a que aguarda resposta (nao e terminada, `isFinishedAgentRun`; a decisao e da thread, ADR 0046). */
export const settledRuns = (runs: readonly AgentRunDto[]) => runs.filter((run) => !isOpenAgentRun(run.status));

/** As execucoes que terminaram, repartidas nas gavetas pela situacao de cada uma (a que nao tem vai para Revisadas). */
export function groupByDrawer(runs: readonly AgentRunDto[], situationOf: (run: AgentRunDto) => TaskSituation | null): Record<TaskSituation, AgentRunDto[]> {
  const groups: Record<TaskSituation, AgentRunDto[]> = { to_review: [], bookmarked: [], reviewed: [] };
  for (const run of runs) groups[situationOf(run) ?? "reviewed"].push(run);
  return groups;
}
