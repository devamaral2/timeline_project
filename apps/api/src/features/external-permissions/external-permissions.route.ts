import type { ExternalWritePermissionsDto } from "@repo/contracts/external-writes";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ExternalPermissionsUseCase } from "./external-permissions.usecase";

// So a sessao (ADR 0095): quem muda o que o agente faz sozinho e a pessoa, nunca um agente com a chave ou o token dela.
export const listExternalPermissionsOperation = {
  method: "GET",
  path: "/api/ai/permissions",
  status: 200,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export const removeExternalPermissionOperation = {
  method: "DELETE",
  path: "/api/ai/permissions/:service/:operation/:owner/:repo",
  status: 204,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export function listExternalPermissionsRoute(permissions: ExternalPermissionsUseCase): ApiRoute<ExternalWritePermissionsDto> {
  return { ...listExternalPermissionsOperation, handler: ({ actor }) => permissions.list(actor.userId) };
}

export function removeExternalPermissionRoute(permissions: ExternalPermissionsUseCase): ApiRoute<void> {
  return {
    ...removeExternalPermissionOperation,
    handler: ({ actor, params }) => permissions.remove(actor.userId, params.service ?? "", params.operation ?? "", params.owner ?? "", params.repo ?? ""),
  };
}
