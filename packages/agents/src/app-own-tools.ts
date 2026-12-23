/**
 * As ferramentas cujo resultado e do proprio app (tarefas, artefatos, projetos, agendamentos, arquivos de agente e o `app.db`).
 * A lista e do que fica de dentro: uma ferramenta que nao esta aqui (e-mail, web, MCP de fora, o box, o codemode, o sub-agente,
 * o mapa e qualquer uma nova) e conteudo de fora. A retencao apaga o resultado dela no prazo (spec #534, #540) e a execucao que a
 * chama passa a `tool` (ADR 0082). O que um registro do app devolvido por elas tem de origem e conferido registro a registro.
 */
export const APP_OWN_TOOLS: ReadonlySet<string> = new Set([
  "apply_changes",
  "ask_user",
  "create_artifact",
  "create_project",
  "create_recurrence",
  "create_scheduled_task",
  "create_task",
  "edit_agent_file",
  "get_artifact",
  "get_recurrence",
  "get_task",
  "list_agenda_tasks",
  "list_agent_files",
  "list_artifacts",
  "list_projects",
  "list_recurrences",
  "list_tasks",
  "list_tracked_tasks",
  "query_sql",
  "read_agent_file",
  "read_skill",
  "save_sleep_night",
  "save_whatsapp_summary",
  "save_workout",
  "send_conversation_to_review",
  "set_conversation_project",
  "update_artifact",
  "update_recurrence",
  "update_task",
]);
