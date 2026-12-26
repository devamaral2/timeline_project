import type { DefaultModelDto } from "@repo/contracts/providers";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { DefaultModelUseCase } from "./default-model.usecase";

export const getDefaultModelOperation = {
  method: "GET",
  path: "/api/ai/default-model",
  status: 200,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export const setDefaultModelOperation = {
  method: "PUT",
  path: "/api/ai/default-model",
  status: 200,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export function getDefaultModelRoute(defaultModel: DefaultModelUseCase): ApiRoute<DefaultModelDto> {
  return { ...getDefaultModelOperation, handler: ({ actor }) => defaultModel.get(actor.userId) };
}

export function setDefaultModelRoute(defaultModel: DefaultModelUseCase): ApiRoute<DefaultModelDto> {
  return { ...setDefaultModelOperation, handler: ({ actor, body }) => defaultModel.set(actor.userId, body) };
}
