/**
 * Os nomes em portugues das ferramentas do MCP da agenda (`mcp__braid__*`) no chat. Copia de `MCP_LABELS` em
 * `apps/api/src/infrastructure/hermes/hermes-tool-labels.ts`, que fica la ate o Hermes sair (S28): um pacote nao importa um app.
 */
const AGENDA_LABELS: Record<string, string> = {
  create_task: "Criou uma tarefa",
  create_artifact: "Criou um artefato",
  create_recurrence: "Criou uma recorrência",
  create_scheduled_task: "Criou uma tarefa agendada",
  update_task: "Editou uma tarefa",
  update_artifact: "Editou um artefato",
  update_recurrence: "Editou uma recorrência",
  get_task: "Leu uma tarefa",
  get_artifact: "Leu um artefato",
  get_recurrence: "Leu uma recorrência",
  list_agenda_tasks: "Listou a agenda",
  list_tracked_tasks: "Listou as tarefas acompanhadas",
  list_artifacts: "Listou os artefatos",
  list_recurrences: "Listou as recorrências",
  search_places: "Buscou um lugar",
  list_projects: "Listou os projetos",
  create_project: "Criou um projeto",
};

/** O rotulo de uma ferramenta do MCP da agenda pelo nome puro (`create_task`). */
export function agendaToolLabel(tool: string): string {
  return AGENDA_LABELS[tool] ?? `Usou ${tool.replace(/_/g, " ")}`;
}
