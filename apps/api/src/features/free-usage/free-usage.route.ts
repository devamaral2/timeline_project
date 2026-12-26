import type { FreeUsageDto } from "@repo/contracts";
import type { FreeActor } from "../../api-core/requests/free-offer";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const getFreeUsageOperation = {
  method: "GET",
  path: "/api/ai/free-usage",
  status: 200,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/ai/free-usage` (spec #436): quanto a pessoa ja usou do total de pedidos gratis e quanto resta; o administrador,
 * que nao tem limite, le `unlimited`. O papel vem do auth neste pedido, nunca do cliente. Sem o uso gratis no ambiente: `off`.
 */
export function getFreeUsageRoute(usage: (actor: FreeActor) => Promise<FreeUsageDto>): ApiRoute<FreeUsageDto> {
  return { ...getFreeUsageOperation, handler: ({ actor }) => usage({ userId: actor.userId, admin: actor.admin === true }) };
}
