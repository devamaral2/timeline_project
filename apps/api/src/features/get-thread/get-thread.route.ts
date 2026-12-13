import type { ThreadDetailDto } from "@repo/contracts";
import type { ThreadsService } from "../../api-core/threads/threads.service";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const getThreadOperation = {
  method: "GET",
  path: "/api/threads/:threadId",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** `GET /api/threads/:threadId`: a thread, o status da ultima execucao e as execucoes dela. */
export function getThreadRoute(threads: ThreadsService): ApiRoute {
  return {
    ...getThreadOperation,
    handler: ({ params, actor }): Promise<ThreadDetailDto> => threads.get(params.threadId as string, actor),
  };
}
