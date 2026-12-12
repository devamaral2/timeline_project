import type { AgentRunDto, AgentRunStatus, ProjectDto } from "@repo/contracts";
import type { FacetDef } from "@/lib/filters/facets";
import { runKindMeta } from "./run-kinds";

const STATUS_NAMES: Record<AgentRunStatus, string> = {
  queued: "Na fila",
  running: "Em andamento",
  succeeded: "Concluída",
  failed: "Falhou",
  cancelled: "Cancelada",
};

export function agentRunStatusName(status: AgentRunStatus): string {
  return STATUS_NAMES[status];
}

/** O valor da ficha de projeto das execucoes que nao pertencem a nenhum. */
export const NO_PROJECT = "none";

/** As facetas da gaveta de filtros da tela de execucoes: Status e Projeto, como nas outras listas. */
export function agentRunFacetDefs(projects: readonly ProjectDto[]): FacetDef<AgentRunDto>[] {
  const names = new Map(projects.map((project) => [project.id, project.name]));
  return [
    {
      id: "status",
      label: "Status",
      valuesOf: (run) => [run.status],
      labelOf: (value) => STATUS_NAMES[value as AgentRunStatus] ?? value,
      order: ["running", "queued", "succeeded", "failed", "cancelled"],
    },
    {
      id: "project",
      label: "Projeto",
      valuesOf: (run) => [run.projectId ?? NO_PROJECT],
      labelOf: (value) => (value === NO_PROJECT ? "Sem projeto" : (names.get(value) ?? value)),
      // As fichas dos projetos seguem a ordem do usuario; "Sem projeto" fecha a fileira.
      order: [...projects.map((project) => project.id), NO_PROJECT],
    },
    {
      id: "kind",
      label: "Tipo",
      valuesOf: (run) => [run.kind],
      labelOf: (value) => runKindMeta(value).label,
    },
  ];
}
