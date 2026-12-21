import { modelOptions, type PersonProviders } from "../../api-core/requests/model-catalog";
import { NotFoundError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const getModelOptionsOperation = {
  method: "GET",
  path: "/api/requests/model/options",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/requests/model/options`: os provedores que a pessoa ligou com a
 * propria chave (spec #434), os modelos de cada um e a escolha padrao dela. Sem
 * nenhum, 404: o modo nao existe para ela.
 */
export function getModelOptionsRoute(person: (userId: string) => Promise<PersonProviders>): ApiRoute {
  return {
    ...getModelOptionsOperation,
    handler: async ({ actor }) => {
      const options = await modelOptions(await person(actor.userId), actor.userId);
      if (!options) throw new NotFoundError();
      return options;
    },
  };
}
