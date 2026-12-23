import type { AgentsStore } from "@repo/agents/store";

/** Quanto tempo depois de a execucao terminar o que veio de fora fica no registro (spec #534). */
export const OUTSIDE_CONTENT_RETENTION_MS = 30 * 24 * 60 * 60_000;
/** Quantas execucoes uma varredura trata: o atraso se paga aos poucos, sem prender o banco. */
export const OUTSIDE_CONTENT_BATCH = 50;
/** O que fica no lugar do conteudo. */
export const OUTSIDE_CONTENT_REMOVED_MARK = "[conteúdo removido pelo prazo de 30 dias]";

/**
 * As ferramentas cujo resultado e do proprio app (tarefas, artefatos, projetos, agendamentos, arquivos de agente e o `app.db`).
 * A lista e do que fica: uma ferramenta que nao esta aqui (e-mail, web, MCP de fora, o box, o codemode, o sub-agente, o mapa e
 * qualquer uma nova) tem o resultado apagado no prazo.
 */
export const APP_OWN_TOOLS: ReadonlySet<string> = new Set([
  "apply_changes",
  "ask_user",
  "create_artifact",
  "create_custom_type",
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
  "list_custom_types",
  "list_projects",
  "list_recurrences",
  "list_tasks",
  "list_tracked_tasks",
  "query_sql",
  "read_agent_file",
  "read_skill",
  "save_custom_record",
  "save_sleep_night",
  "save_whatsapp_summary",
  "save_workout",
  "send_conversation_to_review",
  "set_conversation_project",
  "update_artifact",
  "update_custom_type",
  "update_recurrence",
  "update_task",
]);

/** Um lote da retencao: devolve quantas execucoes passaram por ela. */
export async function removeOutsideContent(store: AgentsStore, now: Date): Promise<number> {
  const { runs } = await store.log.removeOutsideContent({
    finishedBefore: new Date(now.getTime() - OUTSIDE_CONTENT_RETENTION_MS),
    fromOutside: (toolName) => !APP_OWN_TOOLS.has(toolName),
    mark: OUTSIDE_CONTENT_REMOVED_MARK,
    limit: OUTSIDE_CONTENT_BATCH,
  });
  return runs;
}
