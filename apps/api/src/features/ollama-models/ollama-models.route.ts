import type { OllamaSearchDto, OllamaTagsDto } from "@repo/contracts";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { OllamaModelsUseCase } from "./ollama-models.usecase";

const session = { authentication: "gateway-session", sessionOnly: true } as const;

export const searchOllamaModelsOperation = { method: "GET", path: "/api/ai/ollama-models", status: 200, ...session } as const satisfies ApiRouteOperation;
export const listOllamaTagsOperation = { method: "GET", path: "/api/ai/ollama-models/tags", status: 200, ...session } as const satisfies ApiRouteOperation;

const single = (value: string | string[] | undefined): string => (Array.isArray(value) ? value.join(" ") : (value ?? ""));

/** `GET /api/ai/ollama-models?q=`: os modelos do Ollama que casam com as palavras. */
export function searchOllamaModelsRoute(models: OllamaModelsUseCase): ApiRoute<OllamaSearchDto> {
  return { ...searchOllamaModelsOperation, handler: ({ query }) => models.search(single(query.q)) };
}

/** `GET /api/ai/ollama-models/tags?name=`: as versoes de um modelo que dao para baixar, com o tamanho e a memoria recomendada. */
export function listOllamaTagsRoute(models: OllamaModelsUseCase): ApiRoute<OllamaTagsDto> {
  return { ...listOllamaTagsOperation, handler: ({ query }) => models.tags(single(query.name)) };
}
