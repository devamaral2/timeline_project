import type {
  ComposioConnectionsDto,
  ComposioToolkitDto,
  StartComposioConnectionResult,
} from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const connectionsRoutes = {
  listConnections: "GET /api/ai/connections",
  searchConnectionToolkits: "GET /api/ai/connections/toolkits",
  startConnection: "POST /api/ai/connections",
  deleteConnection: "DELETE /api/ai/connections/{connectionId}",
} as const;

/** As contas do usuario no Composio; `configured: false` quando o servidor nao tem a chave do Composio. */
export function listConnections(): Promise<ComposioConnectionsDto> {
  return apiRequest<ComposioConnectionsDto>("GET", "/api/ai/connections");
}

/** O catalogo do Composio filtrado pelo texto; vazio traz os mais usados. */
export function searchConnectionToolkits(query: string, limit?: number): Promise<ComposioToolkitDto[]> {
  return apiRequest<ComposioToolkitDto[]>("GET", "/api/ai/connections/toolkits", { query: { query, limit } });
}

/** O Connect Link do servico: a tela leva a pessoa ate ele, e o Composio a devolve ao `callbackUrl`. */
export function startConnection(toolkit: string, callbackUrl: string): Promise<StartComposioConnectionResult> {
  return apiRequest<StartComposioConnectionResult>("POST", "/api/ai/connections", { body: { toolkit, callbackUrl } });
}

export function deleteConnection(connectionId: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/ai/connections/${encodeURIComponent(connectionId)}`);
}
