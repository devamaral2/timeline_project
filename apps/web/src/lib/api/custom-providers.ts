import type { CreateCustomProviderInput, CustomProviderDto, CustomProvidersDto, UpdateCustomProviderInput } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const customProvidersRoutes = {
  listCustomProviders: "GET /api/ai/custom-providers",
  createCustomProvider: "POST /api/ai/custom-providers",
  updateCustomProvider: "PUT /api/ai/custom-providers/{providerId}",
  removeCustomProvider: "DELETE /api/ai/custom-providers/{providerId}",
} as const;

/** Os provedores que a pessoa acrescentou com o endereco dela (ADR 0098). A chave de cada um se salva pelo vault, com o id dele. */
export function listCustomProviders(): Promise<CustomProvidersDto> {
  return apiRequest<CustomProvidersDto>("GET", "/api/ai/custom-providers");
}

export function createCustomProvider(input: CreateCustomProviderInput): Promise<CustomProviderDto> {
  return apiRequest<CustomProviderDto>("POST", "/api/ai/custom-providers", { body: input });
}

/** Troca o nome e os modelos: o endereco de um provedor salvo nao muda. */
export function updateCustomProvider(id: string, input: UpdateCustomProviderInput): Promise<CustomProviderDto> {
  return apiRequest<CustomProviderDto>("PUT", `/api/ai/custom-providers/${encodeURIComponent(id)}`, { body: input });
}

/** Apaga o provedor e a chave dele. */
export function removeCustomProvider(id: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/ai/custom-providers/${encodeURIComponent(id)}`);
}
