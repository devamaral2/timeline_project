import type { AgentRunStatus, ThreadKind, ThreadSituation } from "@repo/contracts";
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

/** Uma thread como a API a ve: sem saber onde ela mora (ADR 0045). */
export interface ThreadRecord {
  id: string;
  userId: string;
  kind: ThreadKind;
  title: string | null;
  /** Nulo so na linha antiga: a API resolve o padrao ao ler (`ThreadsService`). */
  projectId: string | null;
  situation: ThreadSituation | null;
  lastRun: ThreadLastRunRecord | null;
  runCount: number;
  createdAt: Date;
  /** A atividade mais recente: da thread ou de qualquer execucao dela. */
  lastActivityAt: Date;
}

export interface ThreadListQuery {
  /** Uma situacao, ou `none` para as threads comuns. */
  situation?: ThreadSituation | "none";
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
  setSituation(userId: string, id: string, situation: ThreadSituation | null): Promise<ThreadRecord | undefined>;
  /** Da o projeto a thread (e as execucoes) que ainda nao tinha um. */
  assignProject(userId: string, id: string, projectId: string): Promise<void>;
}
