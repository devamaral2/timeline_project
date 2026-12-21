import type { TranscriptionFailureCode, TranscriptionResult, TranscriptionStage } from "@repo/contracts";

export {
  TRANSCRIPTION_AWAITING_PHASE,
  TRANSCRIPTION_DELIVERED_PHASE,
  TRANSCRIPTION_FORMAT_RUN_KIND,
  TRANSCRIPTION_MAX_ATTEMPTS,
  TRANSCRIPTION_PLACING_PHASE,
  TRANSCRIPTION_RUN_KIND,
} from "@repo/agents/store";

/** Quanto o servico local segura o pedido sem renovar o lease. */
export const TRANSCRIPTION_LEASE_MS = 5 * 60 * 1000;

/**
 * O teto da entrega, medido no JSON do resultado. Acima dele o pedido falha com
 * `too_large`. O corpo da rota aceita mais que isto (`TRANSCRIPTION_DELIVERY_BODY_LIMIT_BYTES`)
 * para que a recusa seja uma resposta, e nao um corte da conexao.
 */
export const TRANSCRIPTION_DELIVERY_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Onde o documento do pedido ficou ao ser gravado: a Leitura diaria do dia e o documento dele. Ausente na execucao
 * enquanto ela esta em `placing`.
 */
export interface TranscriptionPlace {
  readingTaskId: string;
  artifactId: string;
}

/** O que o pedido guarda: o suficiente para reconhece-lo e para a entrega achar o documento (`payload` e `meta` da execucao). */
export interface TranscriptionRequestData {
  /** O endereco canonico do video (`https://www.youtube.com/watch?v=ID`). */
  url: string;
  /** O dia do pedido (`AAAA-MM-DD` no fuso das tarefas): e a Leitura diaria dele que a entrega devolve para a fazer. */
  day: string;
  videoId: string;
  /** Ausente enquanto a execucao esta em `placing` (a queda entre a execucao e o documento). */
  readingTaskId?: string;
  artifactId?: string;
}

/** O pedido do mesmo video no mesmo dia que ainda espera o servico local ou a formatacao, ou o que acabou de nascer. */
export interface OpenedTranscription {
  requestId: string;
  /** Nasceu agora; falso: ja existia. */
  created: boolean;
  data: TranscriptionRequestData;
}

/** O pedido que esgotou as reservas (ou que falhou sem o documento dizer por que): o codigo da falha e os dados para o documento. */
export interface FailedTranscription {
  requestId: string;
  code: TranscriptionFailureCode;
  data: TranscriptionRequestData;
}

/** O pedido que o servico local acabou de reservar. */
export interface ReservedTranscription {
  requestId: string;
  /** O endereco canonico do video. */
  url: string;
  leaseToken: string;
  leaseExpiresAt: Date;
}

/**
 * O pedido de transcricao como execucao `transcription` do `agents.db` (#354; ADR 0029): a execucao nasce em `placing`, o
 * documento entra na leitura e ela passa a `awaiting_transcription`, em que o servico local a reserva (o job da execucao
 * nunca tem handler no worker: so a API o reserva, com lease de `TRANSCRIPTION_LEASE_MS` e o token de fencing como
 * `leaseToken`). Entregar fecha a execucao com o resultado cru e enfileira `transcription-format` na mesma transacao.
 */
export interface TranscriptionRuns {
  /**
   * Abre o pedido do video no dia (execucao primeiro, D11): o que ainda espera o servico local ou a formatacao e devolvido
   * sem gravar nada (`created` falso); com o anterior ja terminado, nasce outro.
   */
  open(userId: string, input: { url: string; videoId: string; day: string }, options?: { admin?: boolean }): Promise<OpenedTranscription>;
  /** O documento ficou gravado: a execucao deixa `placing` e passa a esperar o servico local. */
  placed(userId: string, requestId: string, place: TranscriptionPlace): Promise<void>;

  /**
   * O pedido mais antigo da pessoa que espera o servico local, com o lease novo. Antes, o job cujo lease venceu volta para a
   * fila, desde que ainda caiba em `TRANSCRIPTION_MAX_ATTEMPTS`. Sem pedido esperando, nada.
   */
  reserve(userId: string): Promise<ReservedTranscription | undefined>;
  /**
   * Os pedidos da pessoa que falharam e cujo documento ainda nao diz o motivo (a ultima reserva venceu sem entrega, ou a
   * queda veio entre a falha e o documento). Quem chama grava o aviso e chama `noticePlaced`.
   */
  unnoticed(userId: string): Promise<FailedTranscription[]>;
  /** O documento do pedido que falhou ja diz o motivo; `place` e onde ele ficou (outro, se o anterior tinha sido apagado). */
  noticePlaced(userId: string, requestId: string, place: TranscriptionPlace): Promise<void>;
  /** Estende o lease do pedido e guarda o progresso. `undefined` quando o lease nao vale mais (vencido, trocado ou cancelado). */
  renew(
    userId: string,
    input: { requestId: string; leaseToken: string; progress: { stage: TranscriptionStage; percent: number } },
  ): Promise<{ leaseExpiresAt: Date } | undefined>;
  /** Os dados do pedido que `leaseToken` tem reservado: da pessoa, ainda aberto e sem que outro servico tenha ficado com o lease. */
  holding(userId: string, requestId: string, leaseToken: string): Promise<TranscriptionRequestData | undefined>;
  /**
   * O resultado entra: fecha a execucao com o resultado cru e enfileira a formatacao (`transcription-format`, S17), numa
   * transacao so. Sem o lease, `TranscriptionLeaseLostError`.
   */
  accept(
    userId: string,
    input: { requestId: string; leaseToken: string; result: TranscriptionResult; artifactId: string },
  ): Promise<void>;
  /** A falha entra: fecha a execucao como falha com o codigo. Mesma regra do lease. */
  reject(userId: string, input: { requestId: string; leaseToken: string; code: TranscriptionFailureCode }): Promise<void>;

  /** Os dados do pedido da pessoa que ainda nao terminou: esperando o servico local ou a formatacao. */
  openOf(userId: string, requestId: string): Promise<TranscriptionRequestData | undefined>;
  /** A pessoa cancela o pedido (e a formatacao dele, se ja rodava). `false` quando nao ha o que cancelar. */
  cancel(userId: string, requestId: string): Promise<boolean>;
}

/** O pedido deixou de esperar a formatacao (foi cancelado ou terminado) entre a leitura e a gravacao. */
export class TranscriptionNotRunningError extends Error {
  constructor(message = "O pedido de transcrição não está mais em andamento") {
    super(message);
    this.name = "TranscriptionNotRunningError";
  }
}

/** O lease nao e mais de quem o apresenta: venceu, foi trocado, o pedido mudou ou nunca foi dele. */
export class TranscriptionLeaseLostError extends Error {
  constructor(message = "O lease do pedido de transcrição não vale mais") {
    super(message);
    this.name = "TranscriptionLeaseLostError";
  }
}

