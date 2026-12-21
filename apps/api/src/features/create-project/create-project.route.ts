import type { CreateProjectInput, ProjectDto } from "@repo/contracts";
import { assertProjectFields } from "../../api-core/http-input-validation";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { runIdOf } from "../../http/run-header";
import { CreateProjectUseCase } from "./create-project.usecase";

export const createProjectOperation = {
  method: "POST",
  path: "/api/projects",
  status: 201,
  authentication: "gateway-session",
  // O MCP repete a chamada ao retomar uma execucao do agente (ADR 0053): a mesma chave devolve o mesmo projeto, sem 409.
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** `POST /api/projects`: cria um projeto do usuario pelo nome. */
export function createProjectRoute(createProject: CreateProjectUseCase): ApiRoute {
  return {
    ...createProjectOperation,
    handler: ({ body, actor, headers }): Promise<ProjectDto> => {
      assertProjectFields(body as Record<string, unknown>);
      return createProject.execute(body as CreateProjectInput, actor, runIdOf(headers));
    },
  };
}
