import type { JobStatus, RunStatus } from "./tables";

export type { JobStatus, RunStatus };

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
  /** A entrada e os metadados da execucao: livre. */
  payload: unknown;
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
