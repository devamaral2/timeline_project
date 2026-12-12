import { NotFoundError } from "../../common/http-errors";
import type { ApiRoute } from "../../http/api-route";
import { startHermesRequestOperation } from "./start-hermes-request.route";

/**
 * `POST /api/requests/hermes` depois da migracao para o runtime dos agentes (S20 do plano da #352): o Hermes nao existe
 * mais, e a rota responde 404 antes de ler o corpo, como respondia com `AI_AUTOMATION` desligado. E assim que os clientes ja
 * descobrem que ele nao existe aqui (o `HermesOffError` do web, o Android e o desktop). Fica fora da tabela de rotas ate a S22b.
 */
export function startHermesRequestGoneRoute(): ApiRoute {
  return {
    ...startHermesRequestOperation,
    handler: async () => {
      throw new NotFoundError();
    },
  };
}
