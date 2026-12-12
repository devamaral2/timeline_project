import type { AgentRunStatus } from "@repo/contracts";

/** Uma execucao de agente como a API a ve: sem saber onde ela mora nem quem a roda. */
export interface AgentRunRecord {
  id: string;
  userId: string;
  kind: string;
  status: AgentRunStatus;
  prompt: string;
  projectId: string | null;
  result: unknown;
  error: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

/** Uma atualizacao da execucao: uma linha do que ela fez, na ordem. `seq` e o cursor. */
export interface AgentRunUpdateRecord {
  seq: number;
  type: string;
  at: Date;
  data: unknown;
}

export interface CreateAgentRunRequest {
  userId: string;
  prompt: string;
  projectId?: string;
}

export interface CancelAgentRunOutcome {
  outcome: "cancelled" | "requested" | "finished";
  /** Ate quando, no pior caso, a execucao continua `running` depois do pedido. Zero quando nao ha espera. */
  maxLatencyMs: number;
}

export interface ReadUpdatesResult {
  updates: AgentRunUpdateRecord[];
  /** O maior `seq` lido (tenha ele virado atualizacao ou nao): de onde a proxima leitura continua. */
  cursor: number;
  /** A leitura chegou ao fim do que existe hoje: nao veio uma pagina cheia. */
  drained: boolean;
}

/**
 * A fronteira da API com o runtime dos agentes (spec #346): criar, listar, ler, cancelar e acompanhar execucoes. A API so
 * conhece esta interface; o outro lado, hoje o `agents.db` que o worker tambem le, pode mudar sem que as rotas mudem.
 * Toda operacao e do usuario: uma execucao de outro nao existe para quem chama.
 */
export interface AgentRuntimeClient {
  createRun(request: CreateAgentRunRequest): Promise<AgentRunRecord>;
  listRuns(userId: string, filter: { projectId?: string; limit?: number }): Promise<AgentRunRecord[]>;
  getRun(userId: string, runId: string): Promise<AgentRunRecord | undefined>;
  /** `undefined`: a execucao nao existe (ou e de outro usuario). */
  cancelRun(userId: string, runId: string): Promise<CancelAgentRunOutcome | undefined>;
  /** As atualizacoes com `seq` maior que `afterSeq`, em ordem. Nao entram as linhas que so existem para o runtime. */
  readUpdates(userId: string, runId: string, afterSeq: number, limit: number): Promise<ReadUpdatesResult>;
}
