import type { AgentArtifactEdit, AgentTaskEdit, AgentWorkoutInput, FoodData, SleepData } from "@repo/domain";
import type { ArtifactEditOutput, FoodEditOutput, SleepEditOutput, TaskEditOutput, TrainingEditOutput } from "./schemas";
import { SLEEP_NIGHT_KEYS } from "./schemas";

/** O que a edicao grava, na forma das ferramentas de dominio (`applyChanges`): a tarefa ou o artefato do alvo, e nada mais. */
export interface EditPlan {
  taskEdit?: AgentTaskEdit;
  artifactEdit?: AgentArtifactEdit;
}

/** Um horario que o modelo errou nao derruba o pedido: cai no que ja estava. */
function instant(value: string | null | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

const defined = <T extends object>(fields: T): Partial<T> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;

/** Ha o que gravar? Sem mudanca nenhuma, o pedido falha com `nothing_to_change` (nunca pergunta de volta). */
export function hasChanges(plan: EditPlan): boolean {
  if (plan.taskEdit) {
    const { id: _id, subtasks = [], ...fields } = plan.taskEdit;
    return subtasks.length > 0 || Object.values(fields).some((value) => value !== undefined);
  }
  if (plan.artifactEdit) {
    const { id: _id, ...fields } = plan.artifactEdit;
    return Object.values(fields).some((value) => value !== undefined);
  }
  return false;
}

/** `null` e "nao muda"; `""` no local tira o local. */
export function taskPlan(edit: TaskEditOutput["edits"][number]): EditPlan {
  return {
    taskEdit: {
      id: edit.id,
      ...defined({
        name: edit.name ?? undefined,
        kind: edit.kind ?? undefined,
        status: edit.status ?? undefined,
        priority: edit.priority ?? undefined,
        description: edit.description ?? undefined,
        location: edit.location ?? undefined,
        tags: edit.tags ?? undefined,
        startedAt: instant(edit.startedAt),
        estimatedFinishAt: instant(edit.estimatedFinishAt),
        finishedAt: instant(edit.finishedAt),
      }),
      ...(edit.subtasks.length > 0
        ? {
            subtasks: edit.subtasks.map((subtask) =>
              defined({
                name: subtask.name,
                status: subtask.status ?? undefined,
                priority: subtask.priority ?? undefined,
                startedAt: instant(subtask.startedAt),
                estimatedFinishAt: instant(subtask.estimatedFinishAt),
                description: subtask.description ?? undefined,
              }) as NonNullable<AgentTaskEdit["subtasks"]>[number],
            ),
          }
        : {}),
    },
  };
}

export function artifactPlan(edit: ArtifactEditOutput["edits"][number]): EditPlan {
  return {
    artifactEdit: {
      id: edit.id,
      ...defined({ name: edit.name ?? undefined, content: edit.content ?? undefined, tags: edit.tags ?? undefined }),
    },
  };
}

/** Da noite dita, so o que foi dito: `null` fica de fora e `0` entra como valor. */
export function sleepPlan(edit: SleepEditOutput["edits"][number]): EditPlan {
  const spoken: Record<string, string | number> = {};
  for (const key of SLEEP_NIGHT_KEYS) {
    const value = edit[key];
    if (value !== null && value !== undefined) spoken[key] = value;
  }
  return {
    artifactEdit: {
      id: edit.id,
      ...defined({
        name: edit.name ?? undefined,
        tags: edit.tags ?? undefined,
        sleep: Object.keys(spoken).length > 0 ? (spoken as Partial<SleepData>) : undefined,
      }),
    },
  };
}

/** A lista de treinos que o modelo devolve e a que fica; `null` e "os treinos nao mudam". */
export function trainingPlan(edit: TrainingEditOutput["edits"][number]): EditPlan {
  const workouts = edit.workouts?.map((workout): AgentWorkoutInput => ({
    workoutCode: workout.workoutCode,
    duration: workout.duration,
    ...defined({
      calories: workout.calories ?? undefined,
      pace: workout.pace ?? undefined,
      distance: workout.distance ?? undefined,
      sets: workout.workoutCode === "weightlifting" ? (workout.sets ?? []) : undefined,
    }),
  }));
  return { artifactEdit: { id: edit.id, ...defined({ name: edit.name ?? undefined, tags: edit.tags ?? undefined, workouts }) } };
}

/** O titulo e as etiquetas do alimento; o conteudo calculado (`generatedFood`) entra depois, so se a descricao mudou. */
export function foodPlan(edit: FoodEditOutput["edits"][number], generatedFood: FoodData | undefined): EditPlan {
  return {
    artifactEdit: { id: edit.id, ...defined({ name: edit.name ?? undefined, tags: edit.tags ?? undefined, generatedFood }) },
  };
}
