import type { ProjectDetailDto } from "@repo/contracts";
import { parseListSize } from "../../api-core/http-input-validation";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { GetProjectUseCase } from "./get-project.usecase";

export const getProjectOperation = {
  method: "GET",
  path: "/api/projects/:projectId",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** Quantas linhas de cada lista vem quando o pedido nao diz. */
const PAGE_SIZE = 10;

/** `GET /api/projects/:projectId`: os detalhes de um projeto do usuario. Fechada ao visitante do link da agenda. */
export function getProjectRoute(getProject: GetProjectUseCase): ApiRoute {
  return {
    ...getProjectOperation,
    handler: ({ params, query, actor }): Promise<ProjectDetailDto> =>
      getProject.execute(
        {
          projectId: params.projectId as string,
          taskLimit: parseListSize("taskLimit", query.taskLimit as string | undefined, PAGE_SIZE),
          artifactLimit: parseListSize("artifactLimit", query.artifactLimit as string | undefined, PAGE_SIZE),
        },
        actor,
      ),
  };
}
