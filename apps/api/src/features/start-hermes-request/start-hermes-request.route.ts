import { NotFoundError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const startHermesRequestOperation = {
  method: "POST",
  path: "/api/requests/hermes",
  status: 202,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests/hermes` depois da migracao para o runtime dos agentes (#352): o Hermes nao existe mais, e a rota
 * responde 404 antes de ler o corpo, como respondia com `AI_AUTOMATION` desligado. E assim que os clientes ja descobrem que
 * ele nao existe aqui (o `HermesOffError` do web, o Android e o desktop). A S27 apaga a rota e o documento dela.
 */
export function startHermesRequestRoute(): ApiRoute {
  return {
    ...startHermesRequestOperation,
    handler: async () => {
      throw new NotFoundError();
    },
  };
}
