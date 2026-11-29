import type { ProjectInfoDto, UpdateProjectInput } from "@repo/contracts";
import { assertUpdateProjectFields } from "../../api-core/http-input-validation";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { UpdateProjectUseCase } from "./update-project.usecase";

export const updateProjectOperation = {
  method: "PATCH",
  path: "/api/projects/:projectId",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** `PATCH /api/projects/:projectId`: troca a descricao do projeto. */
export function updateProjectRoute(updateProject: UpdateProjectUseCase): ApiRoute {
  return {
    ...updateProjectOperation,
    handler: ({ params, body, actor }): Promise<ProjectInfoDto> => {
      assertUpdateProjectFields(body as Record<string, unknown>);
      return updateProject.execute(
        { projectId: params.projectId as string, description: (body as UpdateProjectInput).description },
        actor,
      );
    },
  };
}
