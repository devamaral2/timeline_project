import type { UsageReservation } from "@repo/agents/store";
import type { AgentRunStatus } from "@repo/contracts";
import type { AgentRunPayload } from "@repo/contracts/agent-runs";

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
  /** O estado fino dentro do `status` (`awaiting_transcription`...); `null` quando nao ha. */
  phase: string | null;
  /** A conversa de que a execucao e um turno; `null` quando esta solta. */
  conversationId: string | null;
  /** A thread a que a execucao pertence (ADR 0045). */
  threadId: string;
  /** Como esta no banco: livre. Quem o devolve ao cliente o reduz as chaves tipadas (`toAgentRunDto`). */
  meta: Record<string, unknown>;
}

/** Uma conversa como a API a ve: so o que decide se um turno pode entrar nela. */
export interface AgentConversationRecord {
  id: string;
  /** `chat` aceita turnos pela API; `local` e o chat do desktop, relatado de fora. */
  kind: string;
  projectId: string | null;
  /** Os metadados como estao: livres. Quem os le valida a chave que usa. */
  meta: Record<string, unknown>;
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
  /** Faz da execucao mais uma desta thread (a do usuario). `ThreadNotFound`: o cliente a trata como 404. */
  threadId?: string;
  /** O registro de uso do pedido (spec #436); no gratis sem vaga, `403` `free_limit_reached` e nada e criado. */
  usage?: UsageReservation;
}

/** Mais um turno de uma conversa que ja existe. */
export interface CreateAgentTurnRequest {
  userId: string;
  conversationId: string;
  prompt: string;
  /**
   * A identidade do turno (o `Idempotency-Key` do cliente): repetir a mesma devolve o turno que ja existe. Sem ela, cada
   * chamada e um turno novo.
   */
  idempotencyKey?: string;
  /** O registro de uso do pedido (ver `CreateAgentRunRequest.usage`). */
  usage?: UsageReservation;
}

/** O turno de conversa (`chat-turn`) que a API cria: o texto, a rota e o que o worker precisa dele. */
export type ChatTurnInput = AgentRunPayload<"chat-turn">;

/** Mais um turno de chat, ou o primeiro de uma conversa nova. */
export interface CreateConversationTurnRequest {
  userId: string;
  /** Sem ela, nasce a conversa de chat que o turno abre. */
  conversationId?: string;
  /**
   * A identidade da conversa nova (o `clientMessageId` da primeira mensagem): repetir a mesma devolve a conversa que ja
   * existe, e nao uma segunda. Sem efeito com `conversationId`.
   */
  conversationKey?: string;
  /** Os metadados da conversa nova (a escolha de modelo, a sessao de origem); na que existe, sao mesclados (o modelo trocado). */
  conversationMeta?: Record<string, unknown>;
  /** Na conversa nova, o projeto dela; na que existe, troca o dela antes do turno entrar (vale sobre o da conversa). */
  projectId?: string;
  /** A identidade do turno (o `clientMessageId`): repetir o mesmo devolve o turno que ja existe. */
  turnId: string;
  payload: ChatTurnInput;
  /** O registro de uso do pedido (ver `CreateAgentRunRequest.usage`). */
  usage?: UsageReservation;
  /** A execucao cuja pergunta o turno responde: a que nao espera mais resposta e 409, conferido ao gravar o turno. */
  answers?: string;
}

export interface ConversationTurn {
  run: AgentRunRecord;
  conversationId: string;
  /** Falso: o turno ja existia (a mesma identidade) e e ele que volta. */
  created: boolean;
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
  /**
   * Cria a execucao como o proximo turno da conversa: os turnos dela rodam um por vez, na ordem, e o projeto e o dela.
   * `undefined`: a conversa nao existe (ou e de outro usuario).
   */
  createTurn(request: CreateAgentTurnRequest): Promise<AgentRunRecord | undefined>;
  /**
   * Cria o turno de chat (`chat-turn`) de uma conversa, e a conversa quando nao e dada: os turnos dela rodam um por vez, na
   * ordem. `undefined`: a conversa dada nao existe (ou e de outro usuario).
   */
  createConversationTurn(request: CreateConversationTurnRequest): Promise<ConversationTurn | undefined>;
  /** `undefined`: a conversa nao existe (ou e de outro usuario). */
  getConversation(userId: string, conversationId: string): Promise<AgentConversationRecord | undefined>;
  listRuns(userId: string, filter: { projectId?: string; limit?: number }): Promise<AgentRunRecord[]>;
  getRun(userId: string, runId: string): Promise<AgentRunRecord | undefined>;
  /**
   * Mescla `patch` nos metadados da execucao, tambem na que ja acabou. `undefined`: a execucao nao existe (ou e de outro
   * usuario).
   */
  setRunMeta(userId: string, runId: string, patch: Record<string, unknown>): Promise<AgentRunRecord | undefined>;
  /** `undefined`: a execucao nao existe (ou e de outro usuario). */
  cancelRun(userId: string, runId: string): Promise<CancelAgentRunOutcome | undefined>;
  /** As atualizacoes com `seq` maior que `afterSeq`, em ordem. Nao entram as linhas que so existem para o runtime. */
  readUpdates(userId: string, runId: string, afterSeq: number, limit: number): Promise<ReadUpdatesResult>;
}
