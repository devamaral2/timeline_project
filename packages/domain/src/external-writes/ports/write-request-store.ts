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
  /** O estado do servico que a aprovacao prende (o commit do pull request), em JSON; o que nao depende de estado nao tem. */
  pinned?: string | undefined;
  /** O resumo criptografico da pessoa, do servico, da ferramenta, dos parametros e do estado preso. */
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

/** O pedido que `create` devolve: `movedFrom` e a execucao de quem um pendente igual acabou de sair. */
export type CreatedWriteRequest = ExternalWriteRequest & { movedFrom?: string };

/** O "sempre permitir": a permissao que se grava junto com a aprovacao, na mesma transacao. */
export interface ExternalWriteGrant {
  /** O que se sabe do destino; `null`: nao deu para conferir. */
  publicDestination: boolean | null;
}

export interface ExternalWriteRequestStore {
  /**
   * Grava o pedido. A mesma chamada (`runId`, `toolCallId`) volta como esta. A acao identica a um pedido em aberto da mesma
   * thread nao cria outro: o que ainda espera a pessoa passa a ser da execucao de agora (volta com o `runId` dela), e o ja
   * aprovado ou em execucao volta como esta, com o `runId` de quem o pediu. Com `withinRun` (execucao sem conversa) so vale o
   * pedido da propria execucao: cada ocorrencia de uma tarefa agendada pede o dela.
   */
  create(request: NewExternalWriteRequest, options?: { withinRun?: boolean }): Promise<CreatedWriteRequest>;
  /** O pedido da pessoa; o de outra nao existe para ela. */
  find(userId: string, id: string): Promise<ExternalWriteRequest | undefined>;
  /** Os pedidos da pessoa numa execucao ou numa thread, ou os que esperam por ela em qualquer uma, na ordem em que foram feitos. */
  list(userId: string, filter: ExternalWriteListFilter): Promise<ExternalWriteRequest[]>;
  /**
   * A decisao da pessoa, numa transicao atomica: so o que ainda espera, dentro do prazo, muda (o vencido passa a `expired`).
   * `changed: false` devolve o pedido como ja estava; `undefined`: ele nao existe para esta pessoa. Com `grant`, a aprovacao
   * tambem libera a operacao no destino, os dois tirados do pedido gravado: ou as duas coisas sao gravadas ou nenhuma, e o
   * pedido que nao cabe liberar (`allowable` falso ou sem destino) nao muda.
   */
  decide(input: { userId: string; id: string; decision: ExternalWriteDecision; now: Date; grant?: ExternalWriteGrant }): Promise<{ request: ExternalWriteRequest; changed: boolean } | undefined>;
  /** O que ainda pode vir a rodar (esperando ou aprovado), de todas as pessoas: o worker confere a execucao de cada um. */
  listOpen(): Promise<ExternalWriteRequest[]>;
  /** O que esperava e passou do prazo passa a `expired`. */
  expirePending(now: Date): Promise<void>;
  /** O pedido que nao pode mais rodar (`voidedRequestDetail` diz quando) passa a `expired`, com o motivo. */
  invalidate(input: { id: string; detail: string; now: Date }): Promise<void>;
  /** Os pedidos das execucoes em que todos ja terminaram e que ainda nao foram continuadas. */
  listToContinue(): Promise<ExternalWriteRequest[]>;
  /** A execucao ja foi continuada (ou nao ha o que continuar). */
  markContinued(input: { userId: string; runId: string; now: Date }): Promise<void>;
  /**
   * Pega ate `limit` aprovados (so os de `ids`, quando dito) e os passa a `executing` numa transacao: nenhum e entregue a dois.
   */
  claimApproved(input: { now: Date; leaseUntil: Date; limit: number; ids?: readonly string[] }): Promise<ClaimedExternalWrite[]>;
  /** O desfecho de quem pegou. `false`: o pedido ja nao e deste `claim`. */
  settle(input: { id: string; claim: string; status: ExternalWriteSettlement; detail: string | undefined; now: Date }): Promise<boolean>;
  /** O que ficou `executing` depois do prazo (o worker caiu) passa a `unknown`, e nao se repete. Devolve quantos. */
  abandonExpired(now: Date): Promise<number>;
}
