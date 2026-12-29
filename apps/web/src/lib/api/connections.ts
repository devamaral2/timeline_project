import type {
  ComposioConnectionsDto,
  ComposioToolkitDetailDto,
  ComposioToolkitDto,
  ComposioToolkitGuideStateDto,
  StartComposioConnectionResult,
} from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const connectionsRoutes = {
  listConnections: "GET /api/ai/connections",
  searchConnectionToolkits: "GET /api/ai/connections/toolkits",
  getConnectionToolkitDetail: "GET /api/ai/connections/toolkits/{slug}",
  refreshConnectionToolkitGuide: "POST /api/ai/connections/toolkits/{slug}/guide/refresh",
  startConnection: "POST /api/ai/connections",
  connectWithKey: "POST /api/ai/connections",
  deleteConnection: "DELETE /api/ai/connections/{connectionId}",
} as const;

/** As contas do usuario no Composio; `configured: false` quando ele nao tem a propria chave do Composio no Vault. */
export function listConnections(): Promise<ComposioConnectionsDto> {
  return apiRequest<ComposioConnectionsDto>("GET", "/api/ai/connections");
}

/** O catalogo do Composio filtrado pelo texto; vazio traz os mais usados. */
export function searchConnectionToolkits(query: string, limit?: number): Promise<ComposioToolkitDto[]> {
  return apiRequest<ComposioToolkitDto[]>("GET", "/api/ai/connections/toolkits", { query: { query, limit } });
}

/** Os detalhes completos de um servico no Composio: contas, links oficiais e suporte no chat. */
export function getConnectionToolkitDetail(slug: string): Promise<ComposioToolkitDetailDto> {
  return apiRequest<ComposioToolkitDetailDto>("GET", `/api/ai/connections/toolkits/${encodeURIComponent(slug)}`);
}

/** Solicita a regeneracao do guia inicial em portugues de um servico do Composio. */
export function refreshConnectionToolkitGuide(slug: string): Promise<ComposioToolkitGuideStateDto> {
  return apiRequest<ComposioToolkitGuideStateDto>(
    "POST",
    `/api/ai/connections/toolkits/${encodeURIComponent(slug)}/guide/refresh`,
  );
}

/**
 * O proximo passo para ligar o servico. `login`: o Connect Link, ate onde a tela leva a pessoa, e o Composio a devolve ao
 * `callbackUrl`. `key`: o servico nao tem login no Composio, e a tela pede os dados de `form`.
 */
export function startConnection(toolkit: string, callbackUrl: string): Promise<StartComposioConnectionResult> {
  return apiRequest<StartComposioConnectionResult>("POST", "/api/ai/connections", { body: { toolkit, callbackUrl } });
}

/** Liga o servico com os dados do `form` dele, que ficam no projeto do Composio da pessoa. */
export async function connectWithKey(toolkit: string, credentials: Record<string, string>): Promise<void> {
  await apiRequest<StartComposioConnectionResult>("POST", "/api/ai/connections", { body: { toolkit, credentials } });
}

export function deleteConnection(connectionId: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/ai/connections/${encodeURIComponent(connectionId)}`);
}
