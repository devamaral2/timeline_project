import type { ExternalWriteRequestDto, ExternalWriteRequestListDto } from "@repo/contracts";
import type { ExternalWriteDecision, ExternalWriteListFilter, ExternalWriteRequest, ExternalWriteRequestStore } from "@repo/domain";
import { ConflictError, NotFoundError } from "../../common/http-errors";

/** As situacoes em que repetir a mesma decisao nao muda nada. */
const ALREADY: Record<ExternalWriteDecision, ReadonlySet<ExternalWriteRequest["status"]>> = {
  approve: new Set(["approved", "executing", "done", "failed", "unknown"]),
  reject: new Set(["rejected"]),
};

/** O que a pessoa ve de um pedido: o cartao que o worker montou, nunca os parametros crus nem o resumo deles. */
function toDto(request: ExternalWriteRequest): ExternalWriteRequestDto {
  return {
    id: request.id,
    runId: request.runId,
    threadId: request.threadId,
    service: request.service,
    status: request.status,
    readOutside: request.origin === "tool",
    createdAt: request.createdAt.toISOString(),
    action: request.card.action,
    fields: request.card.fields,
    ...(request.detail ? { detail: request.detail } : {}),
  };
}

/**
 * Os pedidos de aprovacao de escrita num servico externo (ADR 0095). A API le o cartao e grava a decisao; quem executa o
 * aprovado e o worker, que e quem abre o Vault (ADR 0066).
 */
export class ExternalWritesUseCase {
  constructor(
    private readonly requests: Pick<ExternalWriteRequestStore, "list" | "decide">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(userId: string, filter: ExternalWriteListFilter): Promise<ExternalWriteRequestListDto> {
    return { requests: (await this.requests.list(userId, filter)).map(toDto) };
  }

  /** O pedido que nao existe e o de outra pessoa respondem igual. Quem so deixa a sessao chegar aqui e a rota. */
  async decide(userId: string, id: string, decision: ExternalWriteDecision): Promise<ExternalWriteRequestDto> {
    const result = await this.requests.decide({ userId, id, decision, now: this.clock() });
    if (!result) throw new NotFoundError("Pedido não encontrado.");
    if (!result.changed && !ALREADY[decision].has(result.request.status)) throw new ConflictError("Este pedido já foi decidido.");
    return toDto(result.request);
  }
}
