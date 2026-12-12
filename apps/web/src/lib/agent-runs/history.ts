import type { AgentRunDto, TaskSituation } from "@repo/contracts";
import { isFinishedAgentRun } from "@repo/contracts";
import { NO_PROJECT } from "./run-list";

/** As tres gavetas do historico, na ordem em que aparecem. */
export const HISTORY_DRAWERS: readonly TaskSituation[] = ["to_review", "bookmarked", "reviewed"];

export const DRAWER_TITLES: Record<TaskSituation, string> = {
  to_review: "Para revisão",
  bookmarked: "Para depois",
  reviewed: "Revisadas",
};

export interface HistoryFilter {
  query: string;
  projectId: string;
  kind: string;
}

export const NO_FILTER: HistoryFilter = { query: "", projectId: "", kind: "" };

export function isFiltering(filter: HistoryFilter): boolean {
  return filter.query.trim() !== "" || filter.projectId !== "" || filter.kind !== "";
}

export const activeRuns = (runs: readonly AgentRunDto[]) => runs.filter((run) => !isFinishedAgentRun(run.status));
export const finishedRuns = (runs: readonly AgentRunDto[]) => runs.filter((run) => isFinishedAgentRun(run.status));

/** O filtro do historico: a busca olha o pedido e a razao da falha (o titulo e o pedido), o projeto e o tipo estreitam. */
export function filterRuns(runs: readonly AgentRunDto[], filter: HistoryFilter): AgentRunDto[] {
  const query = filter.query.trim().toLowerCase();
  return runs.filter((run) => {
    if (query && !`${run.prompt} ${run.error ?? ""}`.toLowerCase().includes(query)) return false;
    if (filter.projectId && (run.projectId ?? NO_PROJECT) !== filter.projectId) return false;
    if (filter.kind && run.kind !== filter.kind) return false;
    return true;
  });
}

/** As execucoes que terminaram, repartidas nas gavetas pela situacao de cada uma (a que nao tem vai para Revisadas). */
export function groupByDrawer(runs: readonly AgentRunDto[], situationOf: (run: AgentRunDto) => TaskSituation | null): Record<TaskSituation, AgentRunDto[]> {
  const groups: Record<TaskSituation, AgentRunDto[]> = { to_review: [], bookmarked: [], reviewed: [] };
  for (const run of runs) groups[situationOf(run) ?? "reviewed"].push(run);
  return groups;
}

/** A frase de cima do historico: o filtro conta o que achou; sem filtro diz o que falta revisar. */
export function historySummary(input: { filtering: boolean; shown: number; toReview: number; later: number }): string {
  if (input.filtering) return `${input.shown} ${input.shown === 1 ? "execução" : "execuções"} no filtro`;
  if (input.toReview === 0 && input.later === 0) return "Tudo revisado";
  return [input.toReview ? `${input.toReview} para revisão` : "", input.later ? `${input.later} para depois` : ""].filter(Boolean).join(" · ");
}
