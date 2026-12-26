import type { ExternalWriteRequestDto, ExternalWriteRequestListDto } from "@repo/contracts";
import { voidedRequestDetail } from "@repo/contracts/external-writes";
import type { ExternalWriteDecision, ExternalWriteRequest, ExternalWriteRequestStore } from "@repo/domain";
import { ConflictError, NotFoundError } from "../../common/http-errors";

/** As situacoes em que repetir a mesma decisao nao muda nada. */
const ALREADY: Record<ExternalWriteDecision, ReadonlySet<ExternalWriteRequest["status"]>> = {
  approve: new Set(["approved", "executing", "done", "failed", "unknown"]),
  reject: new Set(["rejected"]),
};

/** O que a pessoa ve de um pedido: o cartao que o worker montou, nunca os parametros crus nem o resumo deles. */
function toDto(request: ExternalWriteRequest, now: Date): ExternalWriteRequestDto {
  return {
    id: request.id,
    runId: request.runId,
    threadId: request.threadId,
    service: request.service,
    // O que passou do prazo ja nao se aprova, ainda que a rodada do worker nao o tenha marcado.
    status: request.status === "pending" && request.expiresAt <= now ? "expired" : request.status,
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
    private readonly requests: Pick<ExternalWriteRequestStore, "list" | "decide" | "find" | "invalidate">,
    /** As execucoes, para recusar o pedido da que foi cancelada ou apagada; sem o runtime dos agentes nao ha quem execute. */
    private readonly runs?: { getRun(userId: string, runId: string): Promise<{ status: string } | undefined> },
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(userId: string, filter: { runId: string } | { threadId: string }): Promise<ExternalWriteRequestListDto> {
    const now = this.clock();
    return { requests: (await this.requests.list(userId, filter)).map((request) => toDto(request, now)) };
  }

  /** O pedido que nao existe e o de outra pessoa respondem igual. Quem so deixa a sessao chegar aqui e a rota. */
  async decide(userId: string, id: string, decision: ExternalWriteDecision): Promise<ExternalWriteRequestDto> {
    const found = await this.requests.find(userId, id);
    if (!found) throw new NotFoundError("Pedido não encontrado.");
    const now = this.clock();
    if (this.runs && found.status === "pending") {
      const detail = voidedRequestDetail((await this.runs.getRun(userId, found.runId))?.status);
      if (detail) {
        await this.requests.invalidate({ id, detail, now });
        throw new ConflictError(detail);
      }
    }
    const result = await this.requests.decide({ userId, id, decision, now });
    if (!result) throw new NotFoundError("Pedido não encontrado.");
    if (!result.changed && !ALREADY[decision].has(result.request.status)) {
      throw new ConflictError(result.request.status === "expired" ? "Este pedido não vale mais." : "Este pedido já foi decidido.");
    }
    return toDto(result.request, now);
  }
}
