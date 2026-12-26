import type { ExternalWriteCardDto, ExternalWriteStatus } from "@repo/contracts";

/**
 * O pedido de aprovacao de uma escrita num servico externo com a chave da pessoa (spec #569, ADR 0095). Mora no `app.db`, ao
 * lado das permissoes: a API grava a decisao, o worker grava o pedido e e o unico que executa o aprovado.
 */

export interface ExternalWriteTarget {
  /** Onde a escrita cai (no GitHub, `dono/repositorio`). */
  target: string;
  branch?: string;
  number?: number;
}

export interface NewExternalWriteRequest {
  userId: string;
  runId: string;
  threadId: string;
  /** Com o `runId`, a identidade da chamada. */
  toolCallId: string;
  service: string;
  tool: string;
  operation: string;
  destination: ExternalWriteTarget | undefined;
  /** `false`: a regra nao aceita "sempre permitir" para esta chamada. */
  allowable: boolean;
  /** Os parametros exatos, no JSON em que foram resumidos: e este texto que o worker manda. */
  args: string;
  /** O resumo criptografico da pessoa, do servico, da ferramenta e dos parametros. */
  digest: string;
  card: ExternalWriteCardDto;
  /** A classe do que a execucao tinha lido ao pedir (ADR 0082). */
  origin: "model" | "tool";
  createdAt: Date;
  expiresAt: Date;
}

export interface ExternalWriteRequest extends NewExternalWriteRequest {
  id: string;
  status: ExternalWriteStatus;
  detail: string | undefined;
  decidedAt: Date | undefined;
  finishedAt: Date | undefined;
}

/** O pedido que este worker pegou para executar: so quem tem o `claim` grava o desfecho. */
export interface ClaimedExternalWrite extends ExternalWriteRequest {
  claim: string;
}

export type ExternalWriteListFilter = { runId: string } | { threadId: string } | { pending: true };

export type ExternalWriteDecision = "approve" | "reject";

export type ExternalWriteSettlement = "done" | "failed" | "unknown";

export interface ExternalWriteRequestStore {
  /**
   * Grava o pedido. A mesma chamada (`runId`, `toolCallId`), ou um pedido igual (`runId`, `digest`) que ainda espera a
   * pessoa, volta como esta: a retomada e a repeticao nao duplicam o cartao.
   */
  create(request: NewExternalWriteRequest): Promise<ExternalWriteRequest>;
  /** Os pedidos da pessoa numa execucao ou numa thread, ou os que esperam por ela em qualquer uma, na ordem em que foram feitos. */
  list(userId: string, filter: ExternalWriteListFilter): Promise<ExternalWriteRequest[]>;
  /**
   * A decisao da pessoa, numa transicao atomica: so o que ainda espera muda. `changed: false` devolve o pedido como ja estava;
   * `undefined`: ele nao existe para esta pessoa.
   */
  decide(input: { userId: string; id: string; decision: ExternalWriteDecision; now: Date }): Promise<{ request: ExternalWriteRequest; changed: boolean } | undefined>;
  /** Pega ate `limit` aprovados e os passa a `executing` numa transacao: nenhum e entregue a dois. */
  claimApproved(input: { now: Date; leaseUntil: Date; limit: number }): Promise<ClaimedExternalWrite[]>;
  /** O desfecho de quem pegou. `false`: o pedido ja nao e deste `claim`. */
  settle(input: { id: string; claim: string; status: ExternalWriteSettlement; detail: string | undefined; now: Date }): Promise<boolean>;
  /** O que ficou `executing` depois do prazo (o worker caiu) passa a `unknown`, e nao se repete. Devolve quantos. */
  abandonExpired(now: Date): Promise<number>;
}
