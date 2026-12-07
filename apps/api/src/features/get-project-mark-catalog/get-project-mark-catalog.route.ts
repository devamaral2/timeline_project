import type { ProjectMarkCatalogDto } from "@repo/contracts";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { GetProjectMarkCatalogUseCase } from "./get-project-mark-catalog.usecase";

export const getProjectMarkCatalogOperation = {
  method: "GET",
  path: "/api/projects/mark-catalog",
  status: 200,
  authentication: "gateway-session",
  sharedRead: true,
} as const satisfies ApiRouteOperation;

/** `GET /api/projects/mark-catalog`: os glifos, as categorias e as cores da marca do projeto (ADR 0034). */
export function getProjectMarkCatalogRoute(getCatalog: GetProjectMarkCatalogUseCase): ApiRoute {
  return {
    ...getProjectMarkCatalogOperation,
    handler: (): Promise<ProjectMarkCatalogDto> => getCatalog.execute(),
    entityTag: (catalog) => (catalog as ProjectMarkCatalogDto).version,
  };
}
