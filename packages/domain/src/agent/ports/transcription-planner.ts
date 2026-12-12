import type { Artifact } from "../../artifacts/entities/artifact.entity";
import type { Task } from "../../tasks/entities/task.entity";
import type { StagedChange } from "./entity-batch-writer";

/** O que o lote do agente grava para pedir a transcricao de um video: o documento, a Leitura diaria e o pedido. */
export interface TranscriptionRequestPlan {
  /** O documento "Transcricao na fila" do video: o id e o de um que ja existia ou o do que o lote cria. */
  artifactId: string;
  artifactName: string;
  /** O pedido de transcricao (a tarefa de agente que o servico local reserva). */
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
  /** O pedido novo (leva a chave do reenvio) e a Leitura diaria, nova ou de volta a fazer. */
  tasks: StagedChange<Task>[];
  /** Roda na transacao do lote: a relacao do pedido com a Leitura diaria e o job do servico local. */
  afterWrite?: (tx: unknown) => Promise<void>;
}

/**
 * Prepara, sem gravar, o pedido de transcricao de um video do YouTube que o agente guardou (ADR 0013, spec #39). Tudo o que
 * ela devolve entra no lote do agente, na mesma transacao: o pedido, o documento e a Leitura diaria existem juntos ou nao
 * existem. `requestKey` e `artifactKey` vem da posicao na chamada: com elas, repetir a chamada nao grava outro pedido.
 */
export interface TranscriptionRequestPlanner {
  plan(input: {
    userId: string;
    runId: string;
    /** O endereco do video, ja canonico (`youtubeSaveOf`). */
    url: string;
    requestKey: string;
    artifactKey: string;
    now: Date;
    /** O projeto dito para o documento: o tira da Leitura diaria no filtro por projeto, como a nota. */
    projectId?: string;
  }): Promise<TranscriptionRequestPlan>;
}
