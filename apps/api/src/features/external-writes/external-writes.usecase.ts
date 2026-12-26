import type { ExternalWriteRequestDto, ExternalWriteRequestListDto } from "@repo/contracts";
import {
  GITHUB_OPERATIONS,
  githubRepository,
  PUBLIC_REPOSITORY_CODE,
  UNKNOWN_REPOSITORY_VISIBILITY_CODE,
  voidedRequestDetail,
  type ExternalOperationInfo,
} from "@repo/contracts/external-writes";
import { allowExternalWriteInputSchema } from "@repo/contracts/schemas";
import type {
  ExternalWriteDecision,
  ExternalWriteGrant,
  ExternalWriteListFilter,
  ExternalWriteRequest,
  ExternalWriteRequestStore,
  WritePermissionStore,
} from "@repo/domain";
import { BadRequestError, ConflictError, HttpError, NotFoundError } from "../../common/http-errors";
import type { RepositoryVisibilityLookup } from "../external-repositories/external-repositories.usecase";

/** As situacoes em que repetir a mesma decisao nao muda nada. */
const ALREADY: Record<ExternalWriteDecision, ReadonlySet<ExternalWriteRequest["status"]>> = {
  approve: new Set(["approved", "executing", "done", "failed", "unknown"]),
  reject: new Set(["rejected"]),
};

const PUBLIC_WARNING = "Este repositório é público: o agente poderá fazer isto nele sem perguntar. Confirme para liberar.";
const UNKNOWN_WARNING = "Não deu para conferir se este repositório é público. Se for, o agente poderá fazer isto nele sem perguntar. Confirme para liberar.";

/**
 * O que "sempre permitir" liberaria neste pedido, ou nada. A API decide por conta propria, pelo pedido gravado e pela tabela de
 * operacoes, sem confiar no botao: fora do catalogo, `.github/`, parametro desconhecido ou destino indeterminado nao cabem.
 */
function alwaysAllowOf({ service, operation, destination, allowable }: ExternalWriteRequest): { action: string; target: string } | undefined {
  if (service !== "github" || !allowable || !destination || !Object.hasOwn(GITHUB_OPERATIONS, operation)) return undefined;
  const info: ExternalOperationInfo = GITHUB_OPERATIONS[operation as keyof typeof GITHUB_OPERATIONS];
  const [owner, repo] = destination.target.split("/");
  if (info.level === "never" || info.allowable === false || githubRepository(owner, repo) !== destination.target) return undefined;
  return { action: info.label, target: destination.target };
}

/** O que a pessoa ve de um pedido: o cartao que o worker montou, nunca os parametros crus nem o resumo deles. */
function toDto(request: ExternalWriteRequest, now: Date): ExternalWriteRequestDto {
  const alwaysAllow = alwaysAllowOf(request);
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
    ...(alwaysAllow ? { alwaysAllow } : {}),
  };
}

/**
 * Os pedidos de aprovacao de escrita num servico externo (ADR 0095). A API le o cartao e grava a decisao; quem executa o
 * aprovado e o worker, que e quem abre o Vault (ADR 0066). O "sempre permitir" grava tambem a permissao, na mesma transacao.
 */
export class ExternalWritesUseCase {
  constructor(
    private readonly requests: Pick<ExternalWriteRequestStore, "list" | "decide" | "find" | "invalidate">,
    private readonly permissions: Pick<WritePermissionStore, "holds">,
    private readonly visibility: RepositoryVisibilityLookup,
    /** As execucoes, para recusar o pedido que a delas anulou; sem o runtime dos agentes nao ha quem execute. */
    private readonly runs?: { getRun(userId: string, runId: string): Promise<{ status: string; conversationId: string | null; error: string | null } | undefined> },
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(userId: string, filter: ExternalWriteListFilter): Promise<ExternalWriteRequestListDto> {
    const now = this.clock();
    const found = await this.requests.list(userId, filter);
    const shown = "pending" in filter ? await this.stillWaiting(userId, found, now) : found;
    return { requests: shown.map((request) => toDto(request, now)) };
  }

  /** O pedido que nao existe e o de outra pessoa respondem igual. Quem so deixa a sessao chegar aqui e a rota. */
  async decide(userId: string, id: string, decision: ExternalWriteDecision): Promise<ExternalWriteRequestDto> {
    const found = await this.requests.find(userId, id);
    if (!found) throw new NotFoundError("Pedido não encontrado.");
    const result = await this.transition(userId, found, decision);
    if (!result.changed && !ALREADY[decision].has(result.request.status)) {
      throw new ConflictError(result.request.status === "expired" ? "Este pedido não vale mais." : "Este pedido já foi decidido.");
    }
    return toDto(result.request, result.now);
  }

  /**
   * "Sempre permitir neste repositorio": aprova o pedido e libera a operacao dele no repositorio dele. Publico, ou sem dar para
   * conferir, so com o aviso confirmado.
   */
  async allow(userId: string, id: string, body: unknown): Promise<ExternalWriteRequestDto> {
    const input = allowExternalWriteInputSchema.safeParse(body ?? {});
    if (!input.success) throw new BadRequestError('Envie só "confirmed": verdadeiro ou falso.');
    const request = await this.requests.find(userId, id);
    if (!request) throw new NotFoundError("Pedido não encontrado.");
    const allowed = alwaysAllowOf(request);
    if (!allowed) throw new BadRequestError("Esta ação não pode ser sempre permitida. Aprove ou recuse o pedido.");
    if (request.status !== "pending") return this.alreadyAllowed(userId, request);
    // O pedido que nao vale mais nao consulta o GitHub nem pede confirmacao de nada: a transicao o recusa.
    await this.refuseVoided(userId, request);
    // Fora da transacao: e uma chamada de rede.
    const seen = request.expiresAt <= this.clock() ? undefined : await this.visibility.lookup(allowed.target);
    if (!input.data.confirmed && seen !== undefined && seen !== "not_public") {
      throw seen === "public"
        ? new HttpError(409, PUBLIC_WARNING, { code: PUBLIC_REPOSITORY_CODE })
        : new HttpError(409, UNKNOWN_WARNING, { code: UNKNOWN_REPOSITORY_VISIBILITY_CODE });
    }
    const grant = { publicDestination: seen === undefined || seen === "unknown" ? null : seen === "public" };
    const result = await this.transition(userId, request, "approve", grant);
    return result.changed ? toDto(result.request, result.now) : this.alreadyAllowed(userId, result.request);
  }

  /**
   * Por onde um pedido muda, com ou sem "sempre permitir": a execucao que o anulou e conferida aqui, e o prazo, na propria
   * gravacao. O que continua depois e do worker, que so ve o pedido decidido.
   */
  private async transition(userId: string, request: ExternalWriteRequest, decision: ExternalWriteDecision, grant?: ExternalWriteGrant) {
    await this.refuseVoided(userId, request);
    const now = this.clock();
    const result = await this.requests.decide({ userId, id: request.id, decision, now, ...(grant ? { grant } : {}) });
    if (!result) throw new NotFoundError("Pedido não encontrado.");
    return { ...result, now };
  }

  private async voidedDetail(userId: string, runId: string): Promise<string | undefined> {
    return this.runs ? voidedRequestDetail(await this.runs.getRun(userId, runId)) : undefined;
  }

  private async refuseVoided(userId: string, { id, runId, status }: ExternalWriteRequest): Promise<void> {
    if (status !== "pending") return;
    const detail = await this.voidedDetail(userId, runId);
    if (!detail) return;
    await this.requests.invalidate({ id, detail, now: this.clock() });
    throw new ConflictError(detail);
  }

  /** Os que a pessoa ainda pode decidir: o vencido e o anulado nao contam, ainda que a rodada do worker nao os tenha marcado. */
  private async stillWaiting(userId: string, requests: readonly ExternalWriteRequest[], now: Date): Promise<ExternalWriteRequest[]> {
    const live = requests.filter((request) => request.expiresAt > now);
    const voided = new Map<string, string | undefined>();
    for (const runId of new Set(live.map((request) => request.runId))) voided.set(runId, await this.voidedDetail(userId, runId));
    return live.filter((request) => voided.get(request.runId) === undefined);
  }

  /** O pedido ja decidido so responde como liberado se a permissao esta gravada: aprovar so uma vez nao a grava. */
  private async alreadyAllowed(userId: string, request: ExternalWriteRequest): Promise<ExternalWriteRequestDto> {
    const { service, operation, destination, status } = request;
    if (destination && ALREADY.approve.has(status) && (await this.permissions.holds(userId, service, [operation], destination.target))) {
      return toDto(request, this.clock());
    }
    throw new ConflictError(status === "expired" || (status === "pending" && request.expiresAt <= this.clock())
      ? "Este pedido não vale mais."
      : "Este pedido já tinha sido decidido, e nada novo foi liberado.");
  }
}
