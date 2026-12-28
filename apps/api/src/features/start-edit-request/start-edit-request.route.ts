import type { FreeOfferReader } from "../../api-core/requests/free-offer";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { editSelectionProblem, type PublishedProviders } from "../../api-core/requests/model-catalog";
import { startEditRequestBody } from "../../api-core/requests/request-input.schemas";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import type { StartStandaloneRequests } from "../../api-core/requests/start-standalone-requests";
import { HttpError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { z } from "zod";

export const startEditRequestOperation = {
  method: "POST",
  path: "/api/requests/edit",
  status: 202,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests/edit`: o pedido de edicao da entidade aberta na tela de detalhe (ADR 006). Com `model`, o modelo
 * precisa estar no catalogo publicado; a chave e a da pessoa, conferida pelo worker (#480). O pedido vira uma execucao `entity-edit` do `agents.db` (a `agent-file-edit`
 * para a skill e o agente do dono); a resposta e o id da execucao.
 */
export function startEditRequestRoute(
  requests: Pick<StartStandaloneRequests, "startEdit">,
  catalog: (userId: string) => Promise<PublishedProviders | undefined>,
  freeOffer: FreeOfferReader,
): ApiRoute {
  return {
    ...startEditRequestOperation,
    handler: async ({ body, actor }) => {
      const parsed = startEditRequestBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      refuseSensitiveData(parsed.data.text);
      const problem = parsed.data.model && (await editSelectionProblem(parsed.data.model, await catalog(actor.userId), undefined, undefined, { admin: actor.admin === true, free: await freeOffer() }));
      if (problem) throw new HttpError(problem.status ?? 400, problem.message, problem.code ? { code: problem.code } : undefined);
      return { requestId: await requests.startEdit(parsed.data, actor) };
    },
  };
}
