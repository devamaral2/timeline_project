import {
  type ChosenRepositoriesDto,
  type ChosenRepositoryDto,
  PUBLIC_REPOSITORY_CODE,
  UNKNOWN_REPOSITORY_VISIBILITY_CODE,
} from "@repo/contracts/external-writes";
import { ApiRequestError, apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const externalRepositoriesRoutes = {
  listChosenRepositories: "GET /api/ai/repositories",
  chooseRepository: "PUT /api/ai/repositories/{owner}/{repo}",
  removeRepository: "DELETE /api/ai/repositories/{owner}/{repo}",
} as const;

/** Nada foi gravado: a pessoa precisa ler o aviso antes (`public`, ou `unknown` quando nao deu para conferir). */
export class RepositoryConfirmationError extends Error {
  constructor(readonly reason: "public" | "unknown") {
    super("repository confirmation required");
    this.name = "RepositoryConfirmationError";
  }
}

const REASONS: Readonly<Record<string, RepositoryConfirmationError["reason"]>> = {
  [PUBLIC_REPOSITORY_CODE]: "public",
  [UNKNOWN_REPOSITORY_VISIBILITY_CODE]: "unknown",
};

const pathOf = (repository: string) => `/api/ai/repositories/${repository.split("/").map(encodeURIComponent).join("/")}`;

export function listChosenRepositories(): Promise<ChosenRepositoriesDto> {
  return apiRequest<ChosenRepositoriesDto>("GET", "/api/ai/repositories");
}

/** `repository` e `dono/nome`. `confirmed`: a pessoa leu o aviso e escolheu assim mesmo. */
export async function chooseRepository(repository: string, confirmed = false): Promise<ChosenRepositoryDto> {
  try {
    return await apiRequest<ChosenRepositoryDto>("PUT", pathOf(repository), { body: confirmed ? { confirmed } : {} });
  } catch (error) {
    const reason = error instanceof ApiRequestError && error.code ? REASONS[error.code] : undefined;
    if (reason) throw new RepositoryConfirmationError(reason);
    throw error;
  }
}

export function removeRepository(repository: string): Promise<void> {
  return apiRequest<void>("DELETE", pathOf(repository));
}
