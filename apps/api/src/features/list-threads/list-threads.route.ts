import { THREAD_SITUATIONS, type ThreadPageDto, type ThreadSituation } from "@repo/contracts";
import { parseListSize } from "../../api-core/http-input-validation";
import type { ThreadsService } from "../../api-core/threads/threads.service";
import { BadRequestError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const listThreadsOperation = {
  method: "GET",
  path: "/api/threads",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

function situationOf(raw: unknown): ThreadSituation | "none" | undefined {
  if (raw === undefined || raw === "") return undefined;
  if (raw === "none" || (typeof raw === "string" && (THREAD_SITUATIONS as readonly string[]).includes(raw))) return raw as ThreadSituation | "none";
  throw new BadRequestError("Invalid situation");
}

/**
 * `GET /api/threads`: as threads do usuario, da atividade mais recente para a mais antiga. `situation` filtra (uma das quatro,
 * ou `none` para as threads comuns), `projectId` filtra por projeto, `limit` (1 a 100, 30 por padrao) e `cursor` paginam.
 */
export function listThreadsRoute(threads: ThreadsService): ApiRoute {
  return {
    ...listThreadsOperation,
    handler: ({ query, actor }): Promise<ThreadPageDto> => {
      const limit = parseListSize("limit", query.limit as string | undefined, DEFAULT_LIMIT);
      if (limit > MAX_LIMIT) throw new BadRequestError("Invalid limit");
      const situation = situationOf(query.situation);
      return threads.list(
        {
          ...(situation ? { situation } : {}),
          ...(typeof query.projectId === "string" && query.projectId !== "" ? { projectId: query.projectId } : {}),
          ...(typeof query.cursor === "string" && query.cursor !== "" ? { cursor: query.cursor } : {}),
          limit,
        },
        actor,
      );
    },
  };
}
