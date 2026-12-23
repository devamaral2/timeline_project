import { isFreeTextArtifactType } from "@repo/contracts/artifact-types";
import type { DataOrigin } from "@repo/contracts/data-origin";
import type { Artifact, ArtifactRepository, FoodData, SleepData, Task, TaskRepository, TrainingData } from "@repo/domain";
import type { EditAgent } from "./prompts";

/** O que o cliente diz que abriu na tela (`entityType` do pedido). */
export type EditEntityType =
  | "task"
  | "artifact"
  | "food_artifact"
  | "sleep_artifact"
  | "training_artifact"
  | "skill_artifact"
  | "agent_artifact";

/** Por que o alvo nao pode ser editado; cada codigo tem o seu texto predefinido abaixo. */
export type TargetFailure = "not_found" | "type_mismatch" | "busy";

/** Os textos predefinidos do pipeline antigo (`ui.json`, `targetFailed`); nada aqui passa por modelo. */
export const TARGET_FAILURE_TEXT: Record<TargetFailure, string> = {
  not_found: "Não encontrei o item para editar.",
  type_mismatch: "Esse item não é do tipo esperado para a edição.",
  busy: "Esse alimento ainda está sendo calculado. Tente de novo em instantes.",
};

/** O codigo de erro do contrato (`RequestErrorCode`) de cada falha de alvo: o `busy` e um conflito, o resto e entrada invalida. */
export const TARGET_FAILURE_CODE: Record<TargetFailure, "invalid_input" | "conflict"> = {
  not_found: "invalid_input",
  type_mismatch: "invalid_input",
  busy: "conflict",
};

/** O agente de edicao de cada tipo de alvo (os arquivos de skill e de agente sao da `agent-file-edit`, nao daqui). */
const AGENT_OF: Partial<Record<EditEntityType, EditAgent>> = {
  task: "task-edit",
  artifact: "artifact-edit",
  food_artifact: "food-edit",
  sleep_artifact: "sleep-edit",
  training_artifact: "training-edit",
};

/** O tipo de artefato que cada `entityType` de artefato exige. O alvo `artifact` vale para qualquer tipo de texto livre. */
const ARTIFACT_TYPES: Partial<Record<EditEntityType, string>> = {
  food_artifact: "food",
  sleep_artifact: "sleep",
  training_artifact: "training",
};

export function agentFor(entityType: EditEntityType): EditAgent | undefined {
  return AGENT_OF[entityType];
}

function matchesTarget(artifactType: string, entityType: EditEntityType): boolean {
  return entityType === "artifact" ? isFreeTextArtifactType(artifactType) : artifactType === ARTIFACT_TYPES[entityType];
}

const iso = (value: Date | undefined) => value?.toISOString() ?? null;

/** O alvo ja conferido: o dono, o tipo e o retrato completo que o modelo recebe. */
export interface LoadedTarget {
  entityType: EditEntityType;
  agent: EditAgent;
  id: string;
  kind: "task" | "artifact";
  /** O tipo do artefato (`food`, `sleep`, `training`, `text`...). */
  artifactType?: string;
  revision: number;
  /** De onde veio o que o alvo guarda (ADR 0082). */
  origin: DataOrigin;
  snapshot: Record<string, unknown>;
  /** Os dados do alimento, para decidir se a descricao mudou e manter a quantidade. */
  food?: FoodData;
}

function taskSnapshot(task: Task): Record<string, unknown> {
  return {
    name: task.name, kind: task.kind, status: task.status ?? null, priority: task.priority,
    description: task.description, location: task.location, tags: task.tags, longRunning: task.longRunning,
    startedAt: iso(task.startedAt), estimatedFinishAt: iso(task.estimatedFinishAt), finishedAt: iso(task.finishedAt),
  };
}

function artifactSnapshot(artifact: Artifact, entityType: EditEntityType): { target: Omit<LoadedTarget, "entityType" | "agent" | "id" | "kind" | "artifactType" | "revision" | "origin">; } | { failure: TargetFailure } {
  const base = { name: artifact.name, tags: artifact.tags };
  switch (entityType) {
    case "food_artifact": {
      const food = artifact.data as FoodData;
      if (food.generation?.status === "pending") return { failure: "busy" };
      return { target: { snapshot: { ...base, description: food.description, items: food.items, totals: food.totals }, food } };
    }
    case "sleep_artifact":
      return { target: { snapshot: { ...base, ...(artifact.data as SleepData) } } };
    case "training_artifact":
      return { target: { snapshot: { ...base, workouts: (artifact.data as TrainingData).workouts } } };
    default:
      return { target: { snapshot: { ...base, text: (artifact.data as { body: string }).body } } };
  }
}

/**
 * Carrega o alvo da edicao e confere dono e tipo: o tipo vem do cliente e e conferido contra a entidade real. Uma tarefa so e
 * alvo se for de pessoa; um alimento ainda sendo calculado nao pode ser editado.
 */
export async function loadTarget(
  repositories: { tasks: Pick<TaskRepository, "findById">; artifacts: Pick<ArtifactRepository, "findById"> },
  userId: string,
  entityType: EditEntityType,
  id: string,
): Promise<LoadedTarget | { failure: TargetFailure }> {
  const agent = agentFor(entityType);
  if (!agent) return { failure: "type_mismatch" };
  if (entityType === "task") {
    const task = await repositories.tasks.findById(id);
    if (!task || task.userId !== userId) return { failure: "not_found" };
    return { entityType, agent, id, kind: "task", revision: task.revision, origin: task.origin, snapshot: taskSnapshot(task) };
  }
  const artifact = await repositories.artifacts.findById(id);
  if (!artifact || artifact.userId !== userId) return { failure: "not_found" };
  if (!matchesTarget(artifact.type, entityType)) return { failure: "type_mismatch" };
  const described = artifactSnapshot(artifact, entityType);
  if ("failure" in described) return described;
  return { entityType, agent, id, kind: "artifact", artifactType: artifact.type, revision: artifact.revision, origin: artifact.origin, ...described.target };
}
