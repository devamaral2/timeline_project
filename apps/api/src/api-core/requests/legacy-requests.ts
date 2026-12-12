import type { RequestDto } from "@repo/contracts";
import { NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { LegacyRequestReader } from "./compat";
import type { RequestOperations } from "./request-operations";

/** O armazenamento antigo (`tasks` do `app.db`): a leitura que a leitura dupla usa e o cancelamento que ainda e dele. */
export interface LegacyRequests extends LegacyRequestReader {
  cancel(id: string, actor: AuthenticatedUser): Promise<RequestDto>;
}

/**
 * O `LegacyRequests` sobre `RequestOperations`: o `RequestDto` antigo sai de `request-view.ts` como sempre (rastro,
 * progresso do job vivo, turnos), byte a byte o que os clientes recebiam antes da leitura dupla.
 */
export class RequestOperationsLegacy implements LegacyRequests {
  constructor(private readonly requests: Pick<RequestOperations, "view" | "list" | "cancel">) {}

  async get(userId: string, id: string): Promise<RequestDto | undefined> {
    try {
      return await this.requests.view(id, { userId });
    } catch (error) {
      // So o "nao existe" (ou e de outro usuario) vira ausencia; qualquer outra falha segue como falha.
      if (error instanceof NotFoundError) return undefined;
      throw error;
    }
  }

  list(userId: string, limit: number): Promise<RequestDto[]> {
    return this.requests.list({ userId }, limit);
  }

  cancel(id: string, actor: AuthenticatedUser): Promise<RequestDto> {
    return this.requests.cancel(id, actor);
  }
}
