import type { CustomProviderDto, CustomProvidersDto } from "@repo/contracts";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { CustomProvidersUseCase } from "./custom-providers.usecase";

const session = { authentication: "gateway-session", sessionOnly: true } as const;

export const listCustomProvidersOperation = { method: "GET", path: "/api/ai/custom-providers", status: 200, ...session } as const satisfies ApiRouteOperation;
export const createCustomProviderOperation = { method: "POST", path: "/api/ai/custom-providers", status: 201, ...session } as const satisfies ApiRouteOperation;
export const updateCustomProviderOperation = { method: "PUT", path: "/api/ai/custom-providers/:providerId", status: 200, ...session } as const satisfies ApiRouteOperation;
export const removeCustomProviderOperation = { method: "DELETE", path: "/api/ai/custom-providers/:providerId", status: 204, ...session } as const satisfies ApiRouteOperation;

export function listCustomProvidersRoute(providers: CustomProvidersUseCase): ApiRoute<CustomProvidersDto> {
  return { ...listCustomProvidersOperation, handler: ({ actor }) => providers.list(actor.userId) };
}

export function createCustomProviderRoute(providers: CustomProvidersUseCase): ApiRoute<CustomProviderDto> {
  return { ...createCustomProviderOperation, handler: ({ actor, body }) => providers.create(actor.userId, body) };
}

export function updateCustomProviderRoute(providers: CustomProvidersUseCase): ApiRoute<CustomProviderDto> {
  return { ...updateCustomProviderOperation, handler: ({ actor, params, body }) => providers.update(actor.userId, params.providerId ?? "", body) };
}

export function removeCustomProviderRoute(providers: CustomProvidersUseCase): ApiRoute<void> {
  return { ...removeCustomProviderOperation, handler: ({ actor, params }) => providers.remove(actor.userId, params.providerId ?? "") };
}
