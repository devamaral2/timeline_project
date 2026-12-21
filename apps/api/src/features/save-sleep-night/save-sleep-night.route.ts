import type { SleepNightResult } from "@repo/contracts";
import { sleepNightInputSchema } from "@repo/contracts/schemas";
import { artifactModelOf } from "@repo/domain";
import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { runIdOf } from "../../http/run-header";
import type { SaveSleepNightUseCase } from "./save-sleep-night.usecase";

export const saveSleepNightOperation = {
  method: "POST",
  path: "/api/tasks/sleep-night",
  status: 200,
  authentication: "gateway-session",
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** Quem escreveu, quando é um agente pelo MCP: os cabeçalhos do turno, como na criação de artefato. */
const MODEL_PROVIDER_HEADER = "x-braid-model-provider";
const MODEL_HEADER = "x-braid-model";

/**
 * `POST /api/tasks/sleep-night`: guarda a noite de sono que o agente leu do relógio, como artefato de Sono e tarefa
 * "Dormir". Quem manda é o agente, pelo MCP, por iniciativa dele.
 */
export function saveSleepNightRoute(saveSleepNight: Pick<SaveSleepNightUseCase, "execute">): ApiRoute {
  return {
    ...saveSleepNightOperation,
    handler: ({ body, actor, headers }): Promise<SleepNightResult> => {
      const parsed = sleepNightInputSchema.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      const writer = artifactModelOf(headers[MODEL_PROVIDER_HEADER], headers[MODEL_HEADER]);
      return saveSleepNight.execute(parsed.data, actor, writer, runIdOf(headers));
    },
  };
}
