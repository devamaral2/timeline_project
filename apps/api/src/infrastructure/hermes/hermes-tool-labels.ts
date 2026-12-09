const EXACT_LABELS: Record<string, string> = {
  terminal: "Executou um comando",
  shell: "Executou um comando",
  run_command: "Executou um comando",
  execute_code: "Executou código",
  read_file: "Leu um arquivo",
  write_file: "Escreveu um arquivo",
  patch: "Editou um arquivo",
  search_files: "Buscou nos arquivos",
  web_search: "Pesquisou na web",
  web_extract: "Leu uma página",
  browser: "Navegou na web",
  skill_view: "Carregou uma skill",
  skills_list: "Listou as skills",
  memory: "Consultou a memória",
  delegate_task: "Delegou um trabalho",
};

const MCP_LABELS: Record<string, string> = {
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

/**
 * Uma ferramenta do MCP da agenda, como o Hermes a nomeia: `mcp__braid__create_task` hoje e `mcp_braid_create_task`
 * nas versoes anteriores. A imagem segue a `stable` e se atualiza em tempos diferentes em cada ambiente.
 */
const AGENDA_MCP_TOOL = /^mcp(_{1,2})braid\1(?!_)(.+)$/;

/** O nome de uma ferramenta vira um rotulo legivel; as do MCP da agenda ficam em portugues. */
export function toolLabel(tool: string): string {
  const exact = EXACT_LABELS[tool];
  if (exact) return exact;
  const mcp = AGENDA_MCP_TOOL.exec(tool)?.[2];
  if (mcp && MCP_LABELS[mcp]) return MCP_LABELS[mcp];
  return `Usou ${tool.replace(/_/g, " ")}`;
}

/** O rotulo de uma ferramenta do MCP da agenda pelo nome puro (`create_task`), como o modo modelo a chama (ADR 0019). */
export function agendaToolLabel(tool: string): string {
  return MCP_LABELS[tool] ?? `Usou ${tool.replace(/_/g, " ")}`;
}
