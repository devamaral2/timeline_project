import type { ChosenRepositoriesDto, ChosenRepositoryDto } from "@repo/contracts/external-writes";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ExternalRepositoriesUseCase } from "./external-repositories.usecase";

// So a sessao (ADR 0095): quem muda o que o agente faz sozinho e a pessoa, nunca um agente com a chave ou o token dela.
export const listChosenRepositoriesOperation = {
  method: "GET",
  path: "/api/ai/repositories",
  status: 200,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export const chooseRepositoryOperation = {
  method: "PUT",
  path: "/api/ai/repositories/:owner/:repo",
  status: 200,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export const removeRepositoryOperation = {
  method: "DELETE",
  path: "/api/ai/repositories/:owner/:repo",
  status: 204,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export function listChosenRepositoriesRoute(repositories: ExternalRepositoriesUseCase): ApiRoute<ChosenRepositoriesDto> {
  return { ...listChosenRepositoriesOperation, handler: ({ actor }) => repositories.list(actor.userId) };
}

export function chooseRepositoryRoute(repositories: ExternalRepositoriesUseCase): ApiRoute<ChosenRepositoryDto> {
  return {
    ...chooseRepositoryOperation,
    handler: ({ actor, params, body }) => repositories.choose(actor.userId, params.owner ?? "", params.repo ?? "", body),
  };
}

export function removeRepositoryRoute(repositories: ExternalRepositoriesUseCase): ApiRoute<void> {
  return { ...removeRepositoryOperation, handler: ({ actor, params }) => repositories.remove(actor.userId, params.owner ?? "", params.repo ?? "") };
}
