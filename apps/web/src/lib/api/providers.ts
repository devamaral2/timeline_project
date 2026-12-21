import type { ProvidersDto } from "@repo/contracts/providers";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const providersRoutes = {
  listProviders: "GET /api/ai/providers",
} as const;

/**
 * Os provedores de modelos que o catalogo do worker publica, com as chaves da pessoa em cada um (spec #434). Ligar e
 * desligar e pelo vault, com o id do provedor no lugar do nome da chave. A tela de Provedores ainda e do #482.
 */
export function listProviders(): Promise<ProvidersDto> {
  return apiRequest<ProvidersDto>("GET", "/api/ai/providers");
}
