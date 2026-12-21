import type { WorkoutSessionResult } from "@repo/contracts";
import { workoutSessionInputSchema } from "@repo/contracts/schemas";
import { artifactModelOf } from "@repo/domain";
import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { runIdOf } from "../../http/run-header";
import type { SaveWorkoutUseCase } from "./save-workout.usecase";

export const saveWorkoutOperation = {
  method: "POST",
  path: "/api/tasks/workout",
  status: 200,
  authentication: "gateway-session",
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** Quem escreveu, quando é um agente pelo MCP: os cabeçalhos do turno, como na criação de artefato. */
const MODEL_PROVIDER_HEADER = "x-braid-model-provider";
const MODEL_HEADER = "x-braid-model";

/**
 * `POST /api/tasks/workout`: guarda o treino que o agente leu do relógio, como artefato (`walking_running`,
 * `treadmill` ou `free_training`) e tarefa de treino, no projeto Saúde.
 */
export function saveWorkoutRoute(saveWorkout: Pick<SaveWorkoutUseCase, "execute">): ApiRoute {
  return {
    ...saveWorkoutOperation,
    handler: ({ body, actor, headers }): Promise<WorkoutSessionResult> => {
      const parsed = workoutSessionInputSchema.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      const writer = artifactModelOf(headers[MODEL_PROVIDER_HEADER], headers[MODEL_HEADER]);
      return saveWorkout.execute(parsed.data, actor, writer, runIdOf(headers));
    },
  };
}
