import { setThreadSituationInputSchema } from "@repo/contracts/schemas";
import type { ThreadDetailDto } from "@repo/contracts";
import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import type { ThreadsService } from "../../api-core/threads/threads.service";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const setThreadSituationOperation = {
  method: "PUT",
  path: "/api/threads/:threadId/situation",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `PUT /api/threads/:threadId/situation`: a decisao da pessoa sobre a thread (`awaiting_review`, `reserved` ou `finished`; `null`
 * nao existe mais). Vale a ultima gravacao, com a execucao aberta ou nao. `routines` e do servidor e e recusada (400), e a thread
 * de uma tarefa agendada em pe recusa qualquer troca (409).
 */
export function setThreadSituationRoute(threads: ThreadsService): ApiRoute {
  return {
    ...setThreadSituationOperation,
    handler: ({ params, body, actor }): Promise<ThreadDetailDto> => {
      const parsed = setThreadSituationInputSchema.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      return threads.setSituation(params.threadId as string, parsed.data, actor);
    },
  };
}
