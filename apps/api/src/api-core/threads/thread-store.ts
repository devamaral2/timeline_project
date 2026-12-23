import type { AgentRunStatus, LocalResponderDto, ThreadKind, ThreadSituation } from "@repo/contracts";
import type { AgentRunRecord } from "../agent-runs/agent-runtime-client";

/** A ultima execucao da thread, so o que a lista mostra. */
export interface ThreadLastRunRecord {
  id: string;
  kind: string;
  status: AgentRunStatus;
  phase: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

/** O agendamento de uma thread de tarefa agendada, como o store o devolve (o `rule` ainda e o que o banco guardou). */
export interface ThreadScheduleRecord {
  agentName: string;
  instruction: string;
  rule: unknown;
  nextRunAt: Date | null;
  /** A que um agente criou ou editou e a pessoa ainda nao ativou (ADR 0081). */
  awaitingActivation: boolean;
}

/** Uma thread como a API a ve: sem saber onde ela mora (ADR 0045). */
export interface ThreadRecord {
  id: string;
  userId: string;
  kind: ThreadKind;
  title: string | null;
  /** Nulo so na linha antiga: a API resolve o padrao ao ler (`ThreadsService`). */
  projectId: string | null;
  /** Sempre uma: a linha antiga sem situacao ja vem como `awaiting_review` do store. */
  situation: ThreadSituation;
  /** O agendamento que ainda vale (a rotina, ou a agendada de uma vez que nao terminou); `null` nas demais. */
  schedule: ThreadScheduleRecord | null;
  /** So na thread local: o programa da maquina que respondeu e o modelo da ultima execucao. */
  local?: LocalResponderDto;
  lastRun: ThreadLastRunRecord | null;
  runCount: number;
  createdAt: Date;
  /** A atividade mais recente: da thread ou de qualquer execucao dela. */
  lastActivityAt: Date;
}

export interface ThreadListQuery {
  /** Uma situacao; sem o campo, todas. */
  situation?: ThreadSituation;
  projectId?: string;
  limit?: number;
  cursor?: string;
}

/** A fronteira da API com as threads. Toda operacao e do usuario: a thread de outro nao existe para quem chama. */
export interface ThreadStore {
  list(userId: string, query: ThreadListQuery): Promise<{ items: ThreadRecord[]; nextCursor: string | null }>;
  get(userId: string, id: string): Promise<ThreadRecord | undefined>;
  /** As `limit` execucoes mais recentes da thread, da mais antiga para a mais nova. */
  runs(userId: string, id: string, limit: number): Promise<AgentRunRecord[]>;
  /**
   * A decisao da pessoa. `"scheduled"`: a thread e a de uma tarefa agendada em pe, que nao muda de situacao (a guarda e do
   * store, na mesma escrita); `undefined`: nao existe.
   */
  setSituation(userId: string, id: string, situation: ThreadSituation): Promise<ThreadRecord | "scheduled" | undefined>;
  /** Da o projeto a thread (e as execucoes) que ainda nao tinha um. */
  assignProject(userId: string, id: string, projectId: string): Promise<void>;
}
