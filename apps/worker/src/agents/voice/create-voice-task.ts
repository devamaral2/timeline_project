import type { DataOrigin } from "@repo/contracts/data-origin";
import { randomUUID } from "node:crypto";
import {
  type AgentNewTask,
  type AgentWorkspace,
  Artifact,
  type EntityBatchWriter,
  ProjectNotFoundError,
  type ProjectQuery,
  Task,
  type WorkoutCatalog,
  type WorkoutCode,
  type WorkoutSnapshot,
} from "@repo/domain";
import type { VoiceCommand } from "@repo/voice";
import { agentWriteKey } from "../domain-capability/domain-capability";
import type { TouchedEntity } from "../domain-capability/run-updates-port";
import { mealTaskName } from "./meal-name";

/** A chamada de escrita da fala: o `toolCallId` sintetico de onde sai a chave de idempotencia de cada coisa criada. */
export const VOICE_WRITE_CALL = "voice";

export interface VoiceTaskDependencies {
  workspace: AgentWorkspace;
  /** O mesmo escritor em lote do dominio; so o treino o usa direto (o lote do agente ainda nao cria treino). */
  batchWriter: EntityBatchWriter;
  workouts: WorkoutCatalog;
  projects: Pick<ProjectQuery, "find">;
}

export interface VoiceTaskInput {
  userId: string;
  runId: string;
  /** A classe da execucao (ADR 0082): a fala e da pessoa, quem monta a tarefa e o modelo. */
  origin: DataOrigin;
  projectId?: string;
  /** A frase falada, que vira a descricao da tarefa: o usuario ve o que foi entendido ao editar. */
  transcript: string;
  command: VoiceCommand;
  /** O lugar dito, ja trocado pelo endereco quando o mapa achou um. */
  location?: string;
  timeZone: string;
}

export interface CreatedVoiceTask {
  taskId: string;
  touched: TouchedEntity[];
}

/**
 * A tarefa que a fala descreve, gravada em `app.db` com a execucao que a criou (`created_by_run_id`) e a chave de
 * idempotencia de cada coisa criada, derivada so da execucao e da posicao: repetir o lote (o retry, o worker atrasado) nao
 * grava nada e devolve o que ja existia. A tarefa de rotina, a refeicao (com o alimento a espera dos nutrientes) e a noite
 * de sono passam pelo lote do agente; o treino e montado aqui, sobre o mesmo escritor, porque o lote do agente ainda nao
 * cria treino.
 */
export async function createVoiceTask(deps: VoiceTaskDependencies, input: VoiceTaskInput): Promise<CreatedVoiceTask> {
  const { command } = input;
  const startedAt = new Date(command.schedule.startedAt);
  const estimatedFinishAt = command.schedule.estimatedFinishAt ? new Date(command.schedule.estimatedFinishAt) : undefined;
  const common = {
    description: input.transcript,
    ...(input.location ? { location: input.location } : {}),
    startedAt,
    ...(estimatedFinishAt ? { estimatedFinishAt } : {}),
    tags: command.input.tags,
  };
  const writeKey = (slot: number) => agentWriteKey(input.runId, VOICE_WRITE_CALL, slot);

  const kind = command.input.kind;
  if (kind === "training") return createTraining(deps, input, common, writeKey);

  const spec = taskSpec(command, input, common);
  const result = await deps.workspace.applyChanges({
    userId: input.userId,
    origin: input.origin,
    runId: input.runId,
    writeKey,
    projectId: input.projectId,
    tasks: [spec],
  });
  const taskId = result.taskIds[0];
  if (!taskId) throw new Error("The voice batch created no task");
  return {
    taskId,
    touched: result.touched.map(({ name: _name, origin: _origin, ...entity }) => entity),
  };
}

function taskSpec(
  command: VoiceCommand,
  input: VoiceTaskInput,
  common: Pick<AgentNewTask, "description" | "location" | "startedAt" | "estimatedFinishAt" | "tags">,
): AgentNewTask {
  const artifacts = command.input.artifacts ?? [];
  const startedAt = common.startedAt as Date;
  switch (command.input.kind) {
    case "meal": {
      const food = artifacts.find((artifact) => artifact.type === "food");
      const text = (food?.type === "food" ? food.data.inputText : "").trim() || input.transcript;
      return { ...common, kind: "meal", name: mealTaskName(startedAt, input.timeZone), foods: text };
    }
    case "sleep": {
      const night = artifacts.find((artifact) => artifact.type === "sleep");
      return { ...common, kind: "sleep", name: "Sono", sleep: night?.type === "sleep" ? night.data : {} };
    }
    default:
      return { ...common, kind: "common", name: command.input.name?.trim() || input.transcript.slice(0, 60) };
  }
}

async function createTraining(
  deps: VoiceTaskDependencies,
  input: VoiceTaskInput,
  common: Pick<AgentNewTask, "description" | "location" | "startedAt" | "estimatedFinishAt" | "tags">,
  writeKey: (slot: number) => string,
): Promise<CreatedVoiceTask> {
  if (input.projectId && !(await deps.projects.find(input.userId, input.projectId))) throw new ProjectNotFoundError();
  const planned = input.command.input.artifacts?.find((artifact) => artifact.type === "training");
  const requested = planned?.type === "training" ? planned.data.workouts : [];
  const definitions = await deps.workouts.findActiveByCodes(requested.map((workout) => workout.workoutCode as WorkoutCode));
  const workouts = requested.map((workout, index): WorkoutSnapshot => {
    const base = { id: randomUUID(), workoutName: definitions[index]?.name ?? workout.workoutCode, calories: workout.calories, duration: workout.duration };
    if (workout.workoutCode === "weightlifting") return { ...base, workoutCode: "weightlifting", sets: [] };
    if (workout.workoutCode === "free") return { ...base, workoutCode: "free" };
    return { ...base, workoutCode: workout.workoutCode, distance: workout.distance, pace: workout.pace };
  });

  const artifact = Artifact.create({
    userId: input.userId,
    type: "training",
    data: { workouts, caloriesBurned: workouts.reduce((total, workout) => total + workout.calories, 0) },
    projectId: input.projectId,
    createdByRunId: input.runId,
    idempotencyKey: writeKey(1),
  });
  const task = Task.create({
    userId: input.userId,
    kind: "training",
    name: "Treino",
    ...common,
    artifactLinks: [{ artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
    projectId: input.projectId,
    createdByRunId: input.runId,
    idempotencyKey: writeKey(0),
  });

  const stored = await deps.batchWriter.commit({
    userId: input.userId,
    origin: input.origin,
    artifacts: [{ op: "create", entity: artifact }],
    tasks: [{ op: "create", entity: task }],
  });
  // O lote reenviado devolve o que ja existia: os ids sao os de la.
  const taskId = stored.replayed?.tasks[0]?.id ?? task.id;
  const artifactId = stored.replayed?.artifacts[0]?.id ?? artifact.id;
  return {
    taskId,
    touched: [
      { kind: "task", id: taskId, operation: "create", linkedTo: [{ kind: "artifact", id: artifactId }] },
      { kind: "artifact", id: artifactId, artifactType: "training", operation: "create", linkedTo: [{ kind: "task", id: taskId }] },
    ],
  };
}
