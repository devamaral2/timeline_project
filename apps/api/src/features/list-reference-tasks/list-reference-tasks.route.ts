import type { TaskCardDto } from "@repo/contracts";
import { BadRequestError } from "../../common/http-errors";
import { parseInstant } from "../../api-core/list-filters";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { ListReferenceTasksUseCase } from "./list-reference-tasks.usecase";

export const listReferenceTasksOperation = {
  method: "GET",
  path: "/api/tasks/reference",
  status: 200,
  authentication: "gateway-session",
  sharedRead: true,
} as const satisfies ApiRouteOperation;

/** `GET /api/tasks/reference`: as tarefas de referencia (sem status) a partir de `from`. */
export function listReferenceTasksRoute(listReferenceTasks: ListReferenceTasksUseCase): ApiRoute {
  return {
    ...listReferenceTasksOperation,
    handler: ({ query, actor }): Promise<TaskCardDto[]> => {
      const from = parseInstant("from", query.from as string | undefined);
      if (!from) throw new BadRequestError("Missing from");
      return listReferenceTasks.execute({ from }, actor);
    },
  };
}
