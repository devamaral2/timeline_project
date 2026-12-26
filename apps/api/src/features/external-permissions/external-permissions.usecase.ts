import {
  CHOSEN_REPOSITORY_OPERATION,
  GITHUB_OPERATIONS,
  githubRepository,
  type ExternalOperationInfo,
  type ExternalWritePermissionDto,
  type ExternalWritePermissionsDto,
} from "@repo/contracts/external-writes";
import type { StoredWritePermission, WritePermissionStore } from "@repo/domain";
import { BadRequestError } from "../../common/http-errors";

const infoOf = (service: string, operation: string): ExternalOperationInfo | undefined =>
  service === "github" && Object.hasOwn(GITHUB_OPERATIONS, operation) ? GITHUB_OPERATIONS[operation as keyof typeof GITHUB_OPERATIONS] : undefined;

function dtoOf({ service, operation, target, publicDestination, createdAt }: StoredWritePermission): ExternalWritePermissionDto {
  const info = infoOf(service, operation);
  return {
    service,
    operation,
    target,
    action: info?.label ?? operation,
    public: publicDestination,
    createdAt: createdAt.toISOString(),
    freeLine: info?.level === "free",
  };
}

/**
 * As permissoes que a pessoa deu pelo cartao ("sempre permitir", ADR 0095): uma operacao num destino. O repositorio escolhido
 * (`chosen_repository`) nao e uma delas: aparece, e sai, pelas rotas dos repositorios. Quem so deixa a sessao chegar aqui sao
 * as rotas.
 */
export class ExternalPermissionsUseCase {
  constructor(private readonly store: Pick<WritePermissionStore, "list" | "revoke">) {}

  async list(userId: string): Promise<ExternalWritePermissionsDto> {
    const stored = await this.store.list(userId);
    return { permissions: stored.filter((item) => item.operation !== CHOSEN_REPOSITORY_OPERATION).map(dtoOf) };
  }

  /** A que nao existe nao e erro. Remover vale para a proxima acao, tambem numa execucao em andamento. */
  async remove(userId: string, service: string, operation: string, owner: string, repo: string): Promise<void> {
    const target = githubRepository(owner, repo);
    if (!target) throw new BadRequestError("Informe o repositório como dono/nome.");
    if (operation === CHOSEN_REPOSITORY_OPERATION) throw new BadRequestError("O repositório escolhido sai pela lista de repositórios.");
    await this.store.revoke(userId, service, operation, target);
  }
}
