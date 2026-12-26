import type { ExternalWriteDecision } from "@repo/domain";
import { BadRequestError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ExternalWritesUseCase } from "./external-writes.usecase";

/**
 * As quatro rotas sao so da sessao (ADR 0095): a chave de acesso, a de dispositivo, o token por execucao e o link da agenda nao
 * aprovam nem leem. Nenhuma esta em `ACCESS_KEY_ROUTES`.
 */
const SESSION = { authentication: "gateway-session", sessionOnly: true, status: 200 } as const;

export const listExternalWritesOperation = { method: "GET", path: "/api/external-writes", ...SESSION } as const satisfies ApiRouteOperation;
export const approveExternalWriteOperation = { method: "POST", path: "/api/external-writes/:requestId/approval", ...SESSION } as const satisfies ApiRouteOperation;
export const rejectExternalWriteOperation = { method: "POST", path: "/api/external-writes/:requestId/rejection", ...SESSION } as const satisfies ApiRouteOperation;

export const allowExternalWriteOperation = { method: "POST", path: "/api/external-writes/:requestId/permission", ...SESSION } as const satisfies ApiRouteOperation;


/** `GET /api/external-writes?runId=`, `?threadId=` ou `?pending=true`: os pedidos de uma execucao, de uma conversa ou os que esperam a pessoa. */
export function listExternalWritesRoute(writes: Pick<ExternalWritesUseCase, "list">): ApiRoute {
  return {
    ...listExternalWritesOperation,
    handler: ({ query, actor }) => {
      const { runId, threadId, pending } = query;
      const asked = [runId, threadId, pending].filter((value) => value !== undefined).length;
      if (asked === 1 && typeof runId === "string" && runId) return writes.list(actor.userId, { runId });
      if (asked === 1 && typeof threadId === "string" && threadId) return writes.list(actor.userId, { threadId });
      if (asked === 1 && pending === "true") return writes.list(actor.userId, { pending: true });
      throw new BadRequestError("Informe runId, threadId ou pending=true.");
    },
  };
}

function decisionRoute(operation: ApiRouteOperation, decision: ExternalWriteDecision, writes: Pick<ExternalWritesUseCase, "decide">): ApiRoute {
  return { ...operation, handler: ({ params, actor }) => writes.decide(actor.userId, params.requestId as string, decision) };
}

export const approveExternalWriteRoute = (writes: Pick<ExternalWritesUseCase, "decide">): ApiRoute => decisionRoute(approveExternalWriteOperation, "approve", writes);
export const rejectExternalWriteRoute = (writes: Pick<ExternalWritesUseCase, "decide">): ApiRoute => decisionRoute(rejectExternalWriteOperation, "reject", writes);

/** "Sempre permitir neste repositorio": aprova e libera a operacao do pedido no repositorio dele. */
export function allowExternalWriteRoute(writes: Pick<ExternalWritesUseCase, "allow">): ApiRoute {
  return { ...allowExternalWriteOperation, handler: ({ params, actor, body }) => writes.allow(actor.userId, params.requestId as string, body) };
}
