/**
 * O pedido de aprovacao de uma escrita num servico externo com a chave da pessoa (spec #569, ADR 0095), como a API o entrega
 * as telas. Todo texto do cartao e montado pelo codigo do worker a partir dos parametros, nunca escrito pelo agente. So a
 * sessao da pessoa dona le e decide.
 */

/**
 * `pending`: espera a pessoa. `approved`: a pessoa disse sim e o worker ainda nao saiu. `executing`: a chamada esta no ar.
 * `done` e `failed`: o desfecho. `rejected`: a pessoa disse nao, e nada foi enviado. `unknown`: o worker parou no meio e a
 * acao pode ou nao ter valido; ela nao se repete. `expired`: passou o prazo sem resposta.
 */
export const EXTERNAL_WRITE_STATUSES = ["pending", "approved", "executing", "done", "rejected", "failed", "unknown", "expired"] as const;
export type ExternalWriteStatus = (typeof EXTERNAL_WRITE_STATUSES)[number];

/** Um parametro da chamada, com o nome que a pessoa le. O `value` vai inteiro. */
export interface ExternalWriteFieldDto {
  label: string;
  value: string;
}

/** O que o cartao mostra: a acao com o destino por extenso e cada parametro. */
export interface ExternalWriteCardDto {
  action: string;
  fields: ExternalWriteFieldDto[];
}

export interface ExternalWriteRequestDto extends ExternalWriteCardDto {
  id: string;
  runId: string;
  threadId: string;
  /** O nome da chave no vault, que e o do servico (`github`). */
  service: string;
  status: ExternalWriteStatus;
  /** A execucao leu conteudo de fora antes de pedir (ADR 0082): o cartao avisa. */
  readOutside: boolean;
  createdAt: string;
  /** O que o servico respondeu, ou por que a acao nao rodou. */
  detail?: string;
}

export interface ExternalWriteRequestListDto {
  requests: ExternalWriteRequestDto[];
}
