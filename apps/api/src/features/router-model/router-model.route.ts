import type { RouterModelDto } from "@repo/contracts/providers";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { RouterModelUseCase } from "./router-model.usecase";

const operation = { path: "/api/ai/router-model", status: 200, authentication: "gateway-session", sessionOnly: true } as const;

export const getRouterModelOperation = { method: "GET", ...operation } as const satisfies ApiRouteOperation;
export const setRouterModelOperation = { method: "PUT", ...operation } as const satisfies ApiRouteOperation;
export const clearRouterModelOperation = { method: "DELETE", ...operation } as const satisfies ApiRouteOperation;

export function getRouterModelRoute(routerModel: RouterModelUseCase): ApiRoute<RouterModelDto> {
  return { ...getRouterModelOperation, handler: ({ actor }) => routerModel.get(actor.userId) };
}

export function setRouterModelRoute(routerModel: RouterModelUseCase): ApiRoute<RouterModelDto> {
  return { ...setRouterModelOperation, handler: ({ actor, body }) => routerModel.set(actor.userId, body) };
}

export function clearRouterModelRoute(routerModel: RouterModelUseCase): ApiRoute<RouterModelDto> {
  return { ...clearRouterModelOperation, handler: ({ actor }) => routerModel.clear(actor.userId) };
}
