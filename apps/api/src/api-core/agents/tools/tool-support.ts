import type { NewEntity, RequestStore } from "../../requests/request-store";
import type { AgentToolContext, AgentToolResult } from "../agent-tool";

/** O que as ferramentas de escrita dividem: o erro como resultado, a ligacao ao passo e o resultado de "guardei isto". */

/** O erro de uma ferramenta volta ao agente como resultado de erro, com o motivo: ele le e decide o que fazer. */
export function failure(error: unknown): AgentToolResult {
  return { failed: true, text: error instanceof Error ? error.message : String(error) };
}

/** Liga ao passo o que a ferramenta gravou e o conta como tocado, para o turno mostrar a previa. */
export async function linkToStep(
  store: Pick<RequestStore, "recordStepEntities">, context: AgentToolContext, entities: readonly NewEntity[],
): Promise<void> {
  await store.recordStepEntities(undefined, { requestId: context.task.requestId, stepId: context.task.stepId, entities });
  context.state.touch(entities);
  for (const entity of entities) context.state.knownIds.add(entity.id);
}

/** O que uma escrita que guarda um artefato e a tarefa dele devolve (treino, noite de sono, resumos do dia). */
export interface SavedArtifactAndTask {
  artifactId: string;
  artifactCreated: boolean;
  taskId: string;
  taskCreated: boolean;
}

/** O resultado de uma escrita que guardou um artefato e a tarefa dele: liga os dois ao passo e devolve o que foi guardado. */
export async function savedResult(
  store: Pick<RequestStore, "recordStepEntities">, context: AgentToolContext, saved: SavedArtifactAndTask,
): Promise<AgentToolResult> {
  await linkToStep(store, context, [
    { kind: "artifact", id: saved.artifactId, operation: saved.artifactCreated ? "create" : "update" },
    { kind: "task", id: saved.taskId, operation: saved.taskCreated ? "create" : "update" },
  ]);
  return { text: JSON.stringify(saved), ids: [saved.artifactId, saved.taskId] };
}
