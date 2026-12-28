import type { CustomProviderDto } from "@repo/contracts/providers";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { CustomProvidersUseCase } from "./custom-providers.usecase";

const session = { authentication: "gateway-session", sessionOnly: true } as const;

export const createCustomProviderOperation = { method: "POST", path: "/api/ai/custom-providers", status: 201, ...session } as const satisfies ApiRouteOperation;
export const updateCustomProviderOperation = { method: "PUT", path: "/api/ai/custom-providers/:id", status: 200, ...session } as const satisfies ApiRouteOperation;
export const removeCustomProviderOperation = { method: "DELETE", path: "/api/ai/custom-providers/:id", status: 204, ...session } as const satisfies ApiRouteOperation;

export function createCustomProviderRoute(customProviders: CustomProvidersUseCase): ApiRoute<CustomProviderDto> {
  return { ...createCustomProviderOperation, handler: ({ actor, body }) => customProviders.create(actor.userId, body) };
}

export function updateCustomProviderRoute(customProviders: CustomProvidersUseCase): ApiRoute<CustomProviderDto> {
  return { ...updateCustomProviderOperation, handler: ({ actor, params, body }) => customProviders.update(actor.userId, params.id ?? "", body) };
}

export function removeCustomProviderRoute(customProviders: CustomProvidersUseCase): ApiRoute<void> {
  return { ...removeCustomProviderOperation, handler: ({ actor, params }) => customProviders.remove(actor.userId, params.id ?? "") };
}
