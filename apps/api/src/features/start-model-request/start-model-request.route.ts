import type { FreeOfferReader } from "../../api-core/requests/free-offer";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import { chatSelectionProblem, type PublishedProviders } from "../../api-core/requests/model-catalog";
import { modelOwnerFor, ownerOnly } from "../../api-core/requests/model-owner";
import { startModelRequestBody } from "../../api-core/requests/request-input.schemas";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import type { StartChatRequests } from "../../api-core/requests/start-chat-requests";
import { ForbiddenError, HttpError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { z } from "zod";

export const startModelRequestOperation = {
  method: "POST",
  path: "/api/requests/model",
  status: 202,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/requests/model`: o modo modelo do chat (ADR 0019). Cada pessoa usa a propria chave (spec #434): o modelo precisa
 * estar no catalogo (400), e sem a chave a execucao falha com o erro proprio. A mensagem vira um turno `chat-turn` de rota
 * `model` no `agents.db`. No Claude Code (ADR 0037), quem nao e o dono da maquina recebe 403 antes de qualquer consulta, que
 * abriria o `claude`.
 */
export function startModelRequestRoute(chat: Pick<StartChatRequests, "startModel">, catalog: (userId: string) => Promise<PublishedProviders | undefined>, freeOffer: FreeOfferReader): ApiRoute {
  return {
    ...startModelRequestOperation,
    handler: async ({ body, actor }) => {
      const parsed = startModelRequestBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      if (!parsed.data.allowSensitive) refuseSensitiveData(parsed.data.text);
      const owner = await modelOwnerFor(parsed.data.model);
      // So do dono, e sem dono (sem chave, chave recusada, auth fora do ar) ninguem passa: o provedor nao esta ligado.
      if (ownerOnly(parsed.data.model) && owner === undefined) throw new InvalidInputError(`O provedor ${parsed.data.model.provider} não está ligado neste ambiente.`);
      if (owner !== undefined && actor.userId !== owner) throw new ForbiddenError();
      const problem = await chatSelectionProblem(parsed.data.model, await catalog(actor.userId), undefined, undefined, { admin: actor.admin === true, free: await freeOffer() });
      if (problem) throw new HttpError(problem.status ?? 400, problem.message, problem.code ? { code: problem.code } : undefined);
      return chat.startModel(parsed.data, actor, owner);
    },
  };
}
