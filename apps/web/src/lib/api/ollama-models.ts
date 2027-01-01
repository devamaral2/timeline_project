import type { OllamaSearchDto, OllamaTagsDto } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const ollamaModelsRoutes = {
  searchOllamaModels: "GET /api/ai/ollama-models",
  listOllamaTags: "GET /api/ai/ollama-models/tags",
} as const;

/** Os modelos do Ollama que casam com as palavras (ADR 0100). Quem fala com o Ollama e a API. */
export function searchOllamaModels(q: string): Promise<OllamaSearchDto> {
  return apiRequest<OllamaSearchDto>("GET", "/api/ai/ollama-models", { query: { q } });
}

/** As versoes de um modelo do Ollama que dao para baixar. O `id` de cada uma vai em `requestMachineModel`. */
export function listOllamaTags(name: string): Promise<OllamaTagsDto> {
  return apiRequest<OllamaTagsDto>("GET", "/api/ai/ollama-models/tags", { query: { name } });
}
