import type { ProvidersDto } from "@repo/contracts/providers";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ProvidersUseCase } from "./providers.usecase";

export const listProvidersOperation = {
  method: "GET",
  path: "/api/ai/providers",
  status: 200,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export function listProvidersRoute(providers: ProvidersUseCase): ApiRoute<ProvidersDto> {
  return { ...listProvidersOperation, handler: ({ actor }) => providers.list(actor.userId) };
}
