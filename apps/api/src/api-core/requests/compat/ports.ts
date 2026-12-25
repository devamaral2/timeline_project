import type { AgentRunStatus, ArtifactType, LocalMachineDto, ProjectDto, RequestScheduledTaskDto, ThreadSituation } from "@repo/contracts";

/**
 * As portas da leitura compativel (`RequestDto` a partir de execucoes de agente). O modelo de leitura e puro: so conhece
 * estes tipos, nunca o `AgentsStore` nem o `app.db`; quem as implementa fica fora (`agents-store-request-source.ts` para o
 * `agents.db`; o dominio, na composicao, para o `app.db`).
 */

export type CompatConversationKind = "chat" | "local";

/** A conversa (`agent_conversations`): o que o chat mostra uma vez para todos os turnos dela. */
export interface CompatConversation {
  id: string;
  userId: string;
  kind: CompatConversationKind;
  title: string | null;
  projectId: string | null;
  /** A identidade de quem relata de fora; na conversa local, `programa:sessao`. */
  externalKey: string | null;
  /** Modo e o que mais a conversa guarda (ver `ConversationMeta`). A escolha de revisao e a da thread (`threadSituation`). */
  meta: Record<string, unknown>;
  /** A situacao da thread da conversa (ADR 0045): a decisao da pessoa (Aguardando revisao ate ela decidir). */
  threadSituation: ThreadSituation;
  createdAt: Date;
  updatedAt: Date;
}

/** Uma execucao (`agent_runs`) como o modelo de leitura a quer. */
export interface CompatRun {
  id: string;
  userId: string;
  kind: string;
  status: AgentRunStatus;
  phase: string | null;
  conversationId: string | null;
  /** A thread da execucao e a situacao dela. */
  threadId: string;
  threadSituation: ThreadSituation;
  projectId: string | null;
  agentId: string | null;
  payload: unknown;
  meta: Record<string, unknown>;
  result: unknown;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
  /** O `clientMessageId` do turno: o `meta.turnId` da execucao ou, sem ele, a chave de idempotencia do job. */
  turnId: string | null;
  /** O cancelamento foi pedido e o worker ainda nao o cumpriu (o job tem `cancel_requested`). */
  cancelRequested: boolean;
}

/**
 * Uma linha do log da execucao no vocabulario da API (`@repo/contracts/agent-runs`): a forma que `GET
 * /api/agent-runs/:id/updates` entrega. A mensagem ja vem reduzida a papel e texto.
 */
export interface CompatUpdate {
  seq: number;
  type: string;
  at: Date;
  data: unknown;
}

/** O agente de uma execucao (a tarefa agendada guarda a instrucao e o nome nele). */
export interface CompatAgent {
  id: string;
  name: string;
  config: unknown;
}

/** O `agents.db`, so a leitura que o pedido precisa. Tudo e do usuario: o de outro nao existe para quem pergunta. */
export interface RequestSource {
  getConversation(userId: string, id: string): Promise<CompatConversation | undefined>;
  getRun(userId: string, id: string): Promise<CompatRun | undefined>;
  /** Os turnos da conversa, na ordem em que foram feitos; com `limit`, so os `limit` mais recentes. */
  turnsOf(userId: string, conversationId: string, limit?: number): Promise<CompatRun[]>;
  lastTurnOf(userId: string, conversationId: string): Promise<CompatRun | undefined>;
  /** As conversas do usuario, as de atividade mais recente primeiro; no maximo `limit`. */
  listConversations(userId: string, limit: number): Promise<CompatConversation[]>;
  /** As execucoes avulsas (sem conversa) dos `kinds`, a mais nova primeiro; no maximo `limit` de cada tipo. */
  listStandaloneRuns(userId: string, kinds: readonly string[], limit: number): Promise<CompatRun[]>;
  /** O log da execucao, em ordem de `seq`: inteiro, ou as primeiras `maxEntries` linhas (o custo da leitura nao cresce com o log). */
  readUpdates(userId: string, runId: string, options?: { maxEntries?: number }): Promise<CompatUpdate[]>;
  getAgent(userId: string, agentId: string): Promise<CompatAgent | undefined>;
  /** As tarefas agendadas que a execucao criou, como estao agora (a que a pessoa apagou nao vem). */
  scheduledTasksCreatedBy(userId: string, runId: string): Promise<RequestScheduledTaskDto[]>;
}

export interface EntityRef {
  kind: "task" | "artifact";
  id: string;
}

export interface EntityDescription {
  name: string;
  artifactType?: ArtifactType;
}

/** O `app.db`, so a leitura que o pedido precisa: o projeto, o que a execucao criou e os nomes das entidades. */
export interface RequestAppData {
  /** O projeto; sem `projectId`, o projeto pessoal do usuario (todo pedido tem um). */
  project(userId: string, projectId: string | null): Promise<ProjectDto>;
  /** As tarefas e os artefatos vivos gravados com o id da execucao em `created_by_run_id`, do mais antigo ao mais novo. */
  createdByRun(userId: string, runId: string): Promise<{ tasks: string[]; artifacts: string[] }>;
  /** Nome (e tipo do artefato) de hoje, lido do `app.db`; a entidade que nao existe mais nao vem no mapa. A chave e `${kind}:${id}`. */
  describe(userId: string, refs: readonly EntityRef[]): Promise<Map<string, EntityDescription>>;
  /** O computador da pessoa que guarda uma conversa `local-model` (nome e se esta ligado); `undefined` se foi removido ou nao e dela. */
  machine(userId: string, machineId: string): Promise<LocalMachineDto | undefined>;
}

export const entityKey = (ref: EntityRef): string => `${ref.kind}:${ref.id}`;
