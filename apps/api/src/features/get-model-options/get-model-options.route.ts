import type { FreeActor } from "../../api-core/requests/free-offer";
import { modelOptions, type PersonProviders } from "../../api-core/requests/model-catalog";
import type { FreeUsageDto } from "@repo/contracts";
import { NotFoundError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const getModelOptionsOperation = {
  method: "GET",
  path: "/api/requests/model/options",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/requests/model/options`: os modelos dos provedores que a pessoa ligou
 * com a propria chave (spec #434), por empresa, e a escolha padrao dela. Sem
 * nenhum, e sem o modelo gratis (spec #436, que entra enquanto ha saldo, e sempre para o administrador), 404: o modo nao
 * existe para ela.
 */
export function getModelOptionsRoute(person: (userId: string) => Promise<PersonProviders>, free?: (actor: FreeActor) => Promise<FreeUsageDto>): ApiRoute {
  return {
    ...getModelOptionsOperation,
    handler: async ({ actor }) => {
      const usage = await free?.({ userId: actor.userId, admin: actor.admin === true });
      const options = await modelOptions(await person(actor.userId), actor.userId, undefined, undefined, usage);
      if (!options) throw new NotFoundError();
      return options;
    },
  };
}
