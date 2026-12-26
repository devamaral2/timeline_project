import type { ExternalWriteRequestDto, ExternalWriteRequestListDto } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada função desta área chama, no formato do catálogo da API. `route-coverage.test.ts` confere. */
export const externalWritesRoutes = {
  listExternalWrites: "GET /api/external-writes",
  approveExternalWrite: "POST /api/external-writes/{requestId}/approval",
  rejectExternalWrite: "POST /api/external-writes/{requestId}/rejection",
} as const;

/** De qual execução ou de qual conversa são os pedidos, ou só os que esperam a pessoa, de qualquer uma. */
export type ExternalWriteFilter = { runId: string } | { threadId: string } | { pending: true };

/** Os pedidos de aprovação de escrita num serviço externo (ADR 0095), do mais antigo para o mais novo. */
export async function listExternalWrites(filter: ExternalWriteFilter): Promise<ExternalWriteRequestDto[]> {
  return (await apiRequest<ExternalWriteRequestListDto>("GET", "/api/external-writes", { query: { ...filter } })).requests;
}

/** O sim da pessoa. Só grava: quem executa é o worker. */
export function approveExternalWrite(requestId: string): Promise<ExternalWriteRequestDto> {
  return apiRequest<ExternalWriteRequestDto>("POST", `/api/external-writes/${encodeURIComponent(requestId)}/approval`);
}

export function rejectExternalWrite(requestId: string): Promise<ExternalWriteRequestDto> {
  return apiRequest<ExternalWriteRequestDto>("POST", `/api/external-writes/${encodeURIComponent(requestId)}/rejection`);
}
