import type { ModelSelection } from "@repo/contracts";
import type {
  CreateCustomProviderInput, CustomProviderDto, DefaultModelDto, FreeUsageDto, ProvidersDto, RouterModelDto, RouterModelSelection, UpdateCustomProviderInput,
} from "@repo/contracts/providers";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const providersRoutes = {
  listProviders: "GET /api/ai/providers",
  createCustomProvider: "POST /api/ai/custom-providers",
  updateCustomProvider: "PUT /api/ai/custom-providers/{id}",
  removeCustomProvider: "DELETE /api/ai/custom-providers/{id}",
  getFreeUsage: "GET /api/ai/free-usage",
  getDefaultModel: "GET /api/ai/default-model",
  setDefaultModel: "PUT /api/ai/default-model",
  getRouterModel: "GET /api/ai/router-model",
  setRouterModel: "PUT /api/ai/router-model",
  clearRouterModel: "DELETE /api/ai/router-model",
} as const;

/**
 * Os provedores de modelos que o catalogo do worker publica, com as chaves da pessoa em cada um (spec #434). Ligar e
 * desligar e pelo vault, com o id do provedor no lugar do nome da chave. A página e `components/providers/providers-screen`.
 */
export function listProviders(): Promise<ProvidersDto> {
  return apiRequest<ProvidersDto>("GET", "/api/ai/providers");
}

/** Uma API de modelos fora do catalogo (ADR 0098). A chave nao vai aqui: ela se salva no vault, com o `id` devolvido. */
export function createCustomProvider(input: CreateCustomProviderInput): Promise<CustomProviderDto> {
  return apiRequest<CustomProviderDto>("POST", "/api/ai/custom-providers", { body: input });
}

/** Troca tudo menos o endereco. */
export function updateCustomProvider(id: string, input: UpdateCustomProviderInput): Promise<CustomProviderDto> {
  return apiRequest<CustomProviderDto>("PUT", `/api/ai/custom-providers/${encodeURIComponent(id)}`, { body: input });
}

/** Remove o cadastro e a chave dele no vault. */
export function removeCustomProvider(id: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/ai/custom-providers/${encodeURIComponent(id)}`);
}

/** Quanto do total de pedidos gratis a pessoa ja usou e quanto resta; o administrador nao tem limite (spec #436). */
export function getFreeUsage(): Promise<FreeUsageDto> {
  return apiRequest<FreeUsageDto>("GET", "/api/ai/free-usage");
}

/** O modelo padrao da pessoa e o estado dele agora (spec #434). */
export function getDefaultModel(): Promise<DefaultModelDto> {
  return apiRequest<DefaultModelDto>("GET", "/api/ai/default-model");
}

export function setDefaultModel(selection: ModelSelection): Promise<DefaultModelDto> {
  return apiRequest<DefaultModelDto>("PUT", "/api/ai/default-model", { body: selection });
}

/** O modelo do roteador da pessoa e o estado dele agora (#481). */
export function getRouterModel(): Promise<RouterModelDto> {
  return apiRequest<RouterModelDto>("GET", "/api/ai/router-model");
}

export function setRouterModel(selection: RouterModelSelection): Promise<RouterModelDto> {
  return apiRequest<RouterModelDto>("PUT", "/api/ai/router-model", { body: selection });
}

/** Volta ao modelo do app. */
export function clearRouterModel(): Promise<RouterModelDto> {
  return apiRequest<RouterModelDto>("DELETE", "/api/ai/router-model");
}
