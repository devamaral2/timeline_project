import type { ConversationKind, JobStatus, RunStatus, ThreadKind, ThreadSituation } from "./tables";

export type { ConversationKind, JobStatus, RunStatus, ThreadKind, ThreadSituation };

export interface Agent {
  id: string;
  userId: string;
  name: string;
  /** Livre: modelo, instrucoes e capabilities, lidos por quem monta o agente. */
  config: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export interface AgentRun {
  id: string;
  userId: string;
  agentId: string | null;
  kind: string;
  /** O projeto do dominio, sem chave estrangeira: ele mora em outro banco. */
  projectId: string | null;
  status: RunStatus;
  /** O estado fino dentro do status (`preparing`, `waiting`, `interrupted`, ...): texto livre, nulo ate alguem o dizer. */
  phase: string | null;
  /** A conversa a que a execucao e um turno, ou nulo. */
  conversationId: string | null;
  /** A thread a que a execucao pertence: sempre uma (a conversa do turno, a rotina, a que a causou ou a propria). */
  threadId: string;
  /** A identidade que quem relata de fora escolheu: unica por usuario e tipo. */
  externalKey: string | null;
  /** A entrada da execucao: livre. */
  payload: unknown;
  /** Metadados que a tela precisa e nao sao a entrada (tipo, titulo...): um objeto livre. */
  meta: Record<string, unknown>;
  result: unknown;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

/** Uma linha do log da execucao: so cresce, e `payload` e livre, tipado por `type`. */
export interface AgentRunEvent {
  runId: string;
  seq: number;
  type: string;
  payload: unknown;
  createdAt: Date;
}

/** `AgentRunEvent` com o nome neutro de quem esta fora deste pacote (ver `AgentsStore.log`). */
export type RunLogEntry = AgentRunEvent;

export interface NewRunEvent {
  type: string;
  payload?: unknown;
}

export interface AgentJob {
  id: string;
  runId: string;
  userId: string;
  kind: string;
  payload: unknown;
  dedupeKey: string | null;
  concurrencyKey: string | null;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  /** Cresce a cada claim; toda escrita da execucao o confere. */
  fencingToken: number;
  leaseUntil: Date | null;
  availableAt: Date;
  cancelRequested: boolean;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

/** A prova de que o worker ainda e o dono do job: o numero que o claim lhe deu. */
export interface JobFence {
  jobId: string;
  fencingToken: number;
}

export interface AgentConversation {
  id: string;
  userId: string;
  kind: ConversationKind;
  title: string | null;
  /** O projeto logico do dominio. */
  projectId: string | null;
  /** A identidade escolhida por quem relata de fora (o `sessionId` local): unica por usuario e tipo. */
  externalKey: string | null;
  /** Modo, escolha de revisao e o que mais a conversa guarda: um objeto livre. */
  meta: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

/** Um pedaco do log de um fluxo de bytes: o deslocamento e o tamanho sao do arquivo de origem. */
export interface LogChunk {
  offset: number;
  bytes: number;
  text: string;
  receivedAt: Date;
}

export interface AgentSchedule {
  agentId: string;
  userId: string;
  projectId: string | null;
  /** O agendamento, como o `@repo/timeline` o entende: livre para este pacote. */
  schedule: unknown;
  /** O proximo instante devido; nulo quando nao ha mais. */
  nextRunAt: Date | null;
  enabled: boolean;
  /** A nova tentativa pendente da execucao que falhou: quando, e qual tentativa sera. */
  retryAt: Date | null;
  attempt: number;
  lastRunId: string | null;
  lastRunAt: Date | null;
  meta: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A thread (ADR 0045): o fio a que toda execucao pertence. O status que ela mostra e o da ultima execucao (`ThreadSummary`),
 * nunca uma copia. `situation` e a decisao da pessoa (nulo: a thread comum); o projeto e logico e so as linhas antigas o
 * trazem nulo (a API resolve o padrao ao ler).
 */
export interface AgentThread {
  id: string;
  userId: string;
  kind: ThreadKind;
  title: string | null;
  projectId: string | null;
  situation: ThreadSituation | null;
  /** O agente da rotina, quando a thread e a tarefa agendada dele. */
  routineAgentId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A thread com o que a lista mostra: a ultima execucao, quantas ha e o instante da ultima atividade. */
export interface ThreadSummary {
  thread: AgentThread;
  lastRun: AgentRun | null;
  runCount: number;
  /** A atividade mais recente (a thread ou qualquer execucao dela): por ele a lista ordena. */
  lastActivityAt: Date;
}
