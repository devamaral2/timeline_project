import {
  CHOSEN_REPOSITORY_OPERATION,
  githubRepository,
  PUBLIC_REPOSITORY_CODE,
  UNKNOWN_REPOSITORY_VISIBILITY_CODE,
  type ChosenRepositoriesDto,
  type ChosenRepositoryDto,
} from "@repo/contracts/external-writes";
import { repositoryConfirmationInputSchema } from "@repo/contracts/schemas";
import type { StoredWritePermission, WritePermissionStore } from "@repo/domain";
import { BadRequestError, HttpError } from "../../common/http-errors";

/** `not_public`: privado ou inexistente, que o GitHub nao distingue para quem nao manda chave. */
export type RepositoryVisibility = "public" | "not_public" | "unknown";

export interface RepositoryVisibilityLookup {
  lookup(repository: string): Promise<RepositoryVisibility>;
}

/**
 * A trava de quem libera escritas num repositorio: publico, ou sem dar para conferir, so com o aviso confirmado. Devolve o que
 * se grava da situacao dele (`null`: nao se sabe). Sem `seen`, nada se conferiu.
 */
export function publicDestinationOf(
  seen: RepositoryVisibility | undefined,
  confirmed: boolean | undefined,
  warnings: { public: string; unknown: string },
): boolean | null {
  if (!confirmed && seen !== undefined && seen !== "not_public") {
    throw seen === "public"
      ? new HttpError(409, warnings.public, { code: PUBLIC_REPOSITORY_CODE })
      : new HttpError(409, warnings.unknown, { code: UNKNOWN_REPOSITORY_VISIBILITY_CODE });
  }
  return seen === undefined || seen === "unknown" ? null : seen === "public";
}

const SERVICE = "github";
const PUBLIC_WARNING = "Este repositório é público: o agente poderá publicar nele sem perguntar. Confirme para escolher.";
const UNKNOWN_WARNING = "Não deu para conferir se este repositório é público. Se for, o agente poderá publicar nele sem perguntar. Confirme para escolher.";

/**
 * Os repositorios em que o agente trabalha sozinho (ADR 0095): uma linha `chosen_repository` por pessoa e repositorio, que o
 * worker le a cada chamada. A API nao abre a chave da pessoa: pergunta ao GitHub sem chave so se o repositorio e publico, e
 * nesse caso, ou sem saber, so grava com o aviso confirmado. Quem so deixa a sessao chegar aqui sao as rotas.
 */
export class ExternalRepositoriesUseCase {
  constructor(
    private readonly store: Pick<WritePermissionStore, "list" | "grant" | "revoke">,
    private readonly visibility: RepositoryVisibilityLookup,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(userId: string): Promise<ChosenRepositoriesDto> {
    const permissions = await this.store.list(userId);
    return {
      repositories: permissions.filter((item) => item.service === SERVICE && item.operation === CHOSEN_REPOSITORY_OPERATION).map(dtoOf),
    };
  }

  async choose(userId: string, owner: string, repo: string, body: unknown): Promise<ChosenRepositoryDto> {
    const target = targetOf(owner, repo);
    const input = repositoryConfirmationInputSchema.safeParse(body ?? {});
    if (!input.success) throw new BadRequestError('Envie só "confirmed": verdadeiro ou falso.');
    const publicDestination = publicDestinationOf(await this.visibility.lookup(target), input.data.confirmed, { public: PUBLIC_WARNING, unknown: UNKNOWN_WARNING });
    const stored = await this.store.grant({
      userId,
      service: SERVICE,
      operation: CHOSEN_REPOSITORY_OPERATION,
      target,
      publicDestination,
      createdBy: userId,
      now: this.now(),
    });
    return dtoOf(stored);
  }

  async remove(userId: string, owner: string, repo: string): Promise<void> {
    await this.store.revoke(userId, SERVICE, CHOSEN_REPOSITORY_OPERATION, targetOf(owner, repo));
  }
}

function targetOf(owner: string, repo: string): string {
  const target = githubRepository(owner, repo);
  if (!target) throw new BadRequestError("Informe o repositório como dono/nome.");
  return target;
}

function dtoOf({ target, publicDestination, createdAt }: StoredWritePermission): ChosenRepositoryDto {
  return { repository: target, public: publicDestination, createdAt: createdAt.toISOString() };
}
