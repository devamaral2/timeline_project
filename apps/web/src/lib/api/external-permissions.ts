import type { ExternalWritePermissionDto, ExternalWritePermissionsDto } from "@repo/contracts/external-writes";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const externalPermissionsRoutes = {
  listExternalPermissions: "GET /api/ai/permissions",
  removeExternalPermission: "DELETE /api/ai/permissions/{service}/{operation}/{owner}/{repo}",
} as const;

/** O que a pessoa marcou como "sempre permitir" (ADR 0095). */
export function listExternalPermissions(): Promise<ExternalWritePermissionsDto> {
  return apiRequest<ExternalWritePermissionsDto>("GET", "/api/ai/permissions");
}

export function removeExternalPermission({ service, operation, target }: Pick<ExternalWritePermissionDto, "service" | "operation" | "target">): Promise<void> {
  const path = [service, operation, ...target.split("/")].map(encodeURIComponent).join("/");
  return apiRequest<void>("DELETE", `/api/ai/permissions/${path}`);
}
