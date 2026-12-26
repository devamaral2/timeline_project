import type { LocalProgram } from "../tasks/local-chat-report";
import type { ArtifactDto } from "../artifacts/artifact.dto";
import type { TurnOptionDto } from "../agent/request.dto";
import type { ProjectDto, TaskCardDto } from "../tasks/task.dto";
import type { TaskSituation } from "../tasks/task-types";

/**
 * Onde a execucao esta. `queued` e `running` seguem (o worker as conduz); `awaiting_user` (Aguardando resposta, ADR 0046) e
 * o agente parado numa pergunta para a pessoa: nao e final e ninguem a conduz; os outros tres sao finais.
 */
export type AgentRunStatus = "queued" | "running" | "awaiting_user" | "succeeded" | "failed" | "cancelled";

/**
 * O que a execucao guarda alem do pedido: tipado, com as chaves conhecidas, todas opcionais. Uma chave que o contrato
 * nao conhece fica de fora da resposta (o banco pode ter mais).
 */
export interface AgentRunMeta {
  /** O titulo curto que o agente deu a execucao; sem ele, quem mostra usa a primeira linha do pedido. */
  title?: string;
  /**
   * A situacao da thread da execucao terminada, na linguagem antiga, para os clientes que ainda a leem (a lista, o detalhe e a
   * resposta de `PUT /api/agent-runs/:runId/situation` a trazem): `awaiting_review` = `to_review`, `reserved` = `bookmarked`, o
   * resto = `reviewed`. Nao e guardada na execucao (ADR 0045).
   */
  situation?: TaskSituation;
  /** O endereco de que a execucao veio (conteudo guardado, transcricao). */
  url?: string;
  /** A tarefa agendada de que esta execucao e uma rodada. */
  scheduledTaskId?: string;
  /** Qual tentativa e esta (a primeira e 1, quando o tipo conta). */
  attempt?: number;
  /**
   * A pergunta em que a execucao parou (`awaiting_user`, ADR 0046): o texto que a pessoa le e responde. Na do Roteador, com as
   * opcoes prontas.
   */
  askUser?: { question: string; options?: TurnOptionDto[] };
  /** No turno da conversa local, o programa da maquina que respondeu. */
  program?: LocalProgram;
}

/** Uma execucao de agente (`agent_runs`): o que foi pedido, onde esta e como acabou. */
export interface AgentRunDto {
  id: string;
  /** O tipo da execucao, que escolhe o agente que a roda. */
  kind: string;
  status: AgentRunStatus;
  /** O pedido que o usuario fez ao agente. */
  prompt: string;
  /** O projeto a que a execucao esta ligada, quando o pedido nomeou um. */
  projectId: string | null;
  /** O que o agente respondeu ao fim; `null` enquanto nao acabou ou quando falhou. */
  result: unknown;
  /** A razao da falha; `null` fora dela. */
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** O estado fino dentro do `status` (`awaiting_transcription`, `routing`, `interrupted`...); `null` quando nao ha. */
  phase: string | null;
  /** A conversa de que a execucao e um turno; `null` quando ela esta solta. */
  conversationId: string | null;
  /** A thread a que a execucao pertence (ADR 0045): a da conversa, a rotina, a que a causou ou a propria. */
  threadId: string;
  meta: AgentRunMeta;
}

/**
 * `GET /api/agent-runs/:runId`: a execucao com o projeto dela e o que ela criou. As tarefas e os artefatos saem do
 * `app.db` por `createdByRunId`, em consultas separadas das do `agents.db`.
 */
export interface AgentRunDetailDto extends AgentRunDto {
  project: ProjectDto | null;
  tasks: TaskCardDto[];
  artifacts: ArtifactDto[];
}

/** `POST /api/agent-runs`. */
export interface CreateAgentRunInput {
  prompt: string;
  /** Ausente, vale o da thread, ou o projeto padrao da pessoa. O projeto precisa ser do usuario. */
  projectId?: string;
  /** Faz da execucao mais uma da thread (a do usuario; senao 404). Ausente, a execucao abre a propria thread. */
  threadId?: string;
  /**
   * Faz da execucao mais um turno desta conversa: os turnos de uma conversa rodam um por vez, na ordem. A conversa precisa
   * existir e ser do usuario (senao 404), e o `projectId`, quando vem, precisa ser o dela. Ausente, a execucao fica solta.
   */
  conversationId?: string;
}

/**
 * Uma atualizacao da execucao: uma linha do que ela fez, em ordem. `seq` cresce de um em um dentro da execucao e e o
 * cursor: quem reconecta pede o que veio depois do ultimo `seq` que viu. O `type` diz a forma de `data`.
 */
export interface AgentRunUpdateDto {
  seq: number;
  type: string;
  at: string;
  data: unknown;
}

/** `GET /api/agent-runs/:runId/updates`: uma pagina de atualizacoes depois do cursor. */
export interface AgentRunUpdatesPageDto {
  items: AgentRunUpdateDto[];
  /** O cursor para a proxima pagina: o `seq` da ultima atualizacao entregue (ou o que o pedido trouxe). */
  cursor: number;
  /** A execucao terminou e nao ha mais nada depois do cursor. */
  finished: boolean;
}

/**
 * `POST /api/agent-runs/:runId/cancel`. `cancelled`: a execucao ainda esperava e parou na hora. `requested`: ela roda
 * em outro processo, que so ve o pedido na proxima consulta de cancelamento do worker (2 s por padrao, independente do
 * lease); `maxLatencyMs` e a espera de pior caso.
 * `finished`: ja tinha acabado, nada mudou.
 */
export interface CancelAgentRunResultDto {
  outcome: "cancelled" | "requested" | "finished";
  /** Ate quando, no pior caso, a execucao continua `running` depois do pedido. Zero quando nao ha espera. */
  maxLatencyMs: number;
}
