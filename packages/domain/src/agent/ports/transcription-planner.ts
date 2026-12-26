import type { Artifact } from "../../artifacts/entities/artifact.entity";
import type { Task } from "../../tasks/entities/task.entity";
import type { StagedChange } from "./entity-batch-writer";

/** Onde o documento do pedido ficou: a Leitura diaria do dia e o documento dele. */
export interface TranscriptionPlacement {
  readingTaskId: string;
  artifactId: string;
}

/**
 * A execucao do pedido de transcricao no `agents.db` (#354, D11: a execucao nasce antes do que ela grava). O planejador a
 * abre antes de preparar o lote e a marca como gravada depois que ele confirma; quem a implementa e o worker.
 */
export interface TranscriptionRunsPort {
  /**
   * A execucao do video no dia: a que ainda espera o servico local ou a formatacao (`created: false`, com `placement` se o
   * documento dela ja foi gravado) ou uma nova, ainda sem lugar.
   */
  open(
    userId: string,
    /** `originRunId`: a execucao do agente que pediu. A mensagem que e so o link conta como este pedido, nao como mensagem (spec #436). */
    input: { url: string; videoId: string; day: string; originRunId?: string | undefined },
  ): Promise<{ requestId: string; created: boolean; placement?: TranscriptionPlacement }>;
  /** O documento do pedido foi gravado: a execucao guarda onde e passa a esperar o servico local. */
  placed(userId: string, requestId: string, place: TranscriptionPlacement): Promise<void>;
  /** A execucao que o planejador abriu e o lote nao usou (a chamada era o reenvio de uma ja gravada): sai da fila. */
  discard(userId: string, requestId: string): Promise<void>;
}

/** O que o lote do agente grava para pedir a transcricao de um video: o documento e a Leitura diaria (o pedido e a execucao do agents.db). */
export interface TranscriptionRequestPlan {
  /** O documento "Transcricao na fila" do video: o id e o de um que ja existia ou o do que o lote cria. */
  artifactId: string;
  artifactName: string;
  /** A execucao do pedido de transcricao (`agents.db`), aberta antes do lote. */
  requestId: string;
  /** A Leitura diaria em que o documento aparece. */
  readingTaskId: string;
  /**
   * O pedido do mesmo video, no mesmo dia, ainda esperando o servico local ou a formatacao: nada a gravar, e este e o
   * pedido. As listas abaixo vem vazias.
   */
  open: boolean;
  /** O documento criado (leva a chave do reenvio) ou o que ja existia, revisado. */
  artifacts: StagedChange<Artifact>[];
  /** A Leitura diaria, nova ou de volta a fazer. */
  tasks: StagedChange<Task>[];
  /**
   * Roda depois que o lote confirmou. `replayed`: o lote era o reenvio de uma chamada ja gravada. Se nao foi, a execucao
   * passa a esperar o servico local; se foi, a execucao aberta de novo e descartada (o pedido da primeira vez ja existe) e
   * a de uma primeira vez que caiu antes de liberar-se e liberada. Uma queda antes dela deixa a execucao em `placing`,
   * que o varredor do worker fecha.
   */
  afterCommit?: (outcome: { replayed: boolean }) => Promise<void>;
}

/**
 * Prepara, sem gravar, o pedido de transcricao de um video do YouTube que o agente guardou (ADR 0013, spec #39). Tudo o que
 * ela devolve entra no lote do agente, na mesma transacao: o pedido, o documento e a Leitura diaria existem juntos ou nao
 * existem. `requestKey` e `artifactKey` vem da posicao na chamada: com elas, repetir a chamada nao grava outro pedido.
 */
export interface TranscriptionRequestPlanner {
  plan(input: {
    userId: string;
    runId?: string;
    /** O endereco do video, ja canonico (`youtubeSaveOf`). */
    url: string;
    requestKey: string;
    artifactKey: string;
    now: Date;
    /** O projeto dito para o documento: o tira da Leitura diaria no filtro por projeto, como a nota. */
    projectId?: string;
  }): Promise<TranscriptionRequestPlan>;
}
