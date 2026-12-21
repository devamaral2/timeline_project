import { randomUUID } from "node:crypto";
import { type AgentRun, type AgentsStore, ConversationNotFoundError, FreeLimitReachedError, type RunLogEntry, ThreadNotFoundError } from "@repo/agents/store";
import { HttpError, NotFoundError } from "../../common/http-errors";
import { DEFAULT_AGENT_RUN_KIND, FREE_LIMIT_REACHED_CODE, type FreeLimitReachedErrorBody, isOpenAgentRun, type ThreadSituation } from "@repo/contracts";
import { taskSituationOfThread } from "../../api-core/threads/threads.service";
import type {
  AgentConversationRecord,
  AgentRunRecord,
  AgentRunUpdateRecord,
  AgentRuntimeClient,
  CancelAgentRunOutcome,
  ConversationTurn,
  CreateConversationTurnRequest,
  CreateAgentRunRequest,
  CreateAgentTurnRequest,
  ReadUpdatesResult,
} from "../../api-core/agent-runs/agent-runtime-client";
import type { ConversationRuntimeClient, ConversationUpdate } from "../../api-core/agent-runs/conversation-runtime-client";
import type { StandaloneRun, StandaloneRunClient, StandaloneRunKind, StandaloneRunRequest } from "../../api-core/agent-runs/standalone-run-client";

/**
 * O `AgentRuntimeClient` sobre o `agents.db`: cria a execucao e o job na mesma transacao, e o worker, outro processo, os
 * pega. A API so importa `@repo/agents/store`, o pedaco sem o pi. Cancelar entre processos so chega ao worker na
 * consulta do cancelamento (`cancelPollMs`, 2 s por padrao, independente do lease): a resposta do cancelamento diz
 * essa espera.
 */
export class AgentsStoreRuntimeClient implements AgentRuntimeClient, ConversationRuntimeClient, StandaloneRunClient {
  constructor(
    private readonly store: AgentsStore,
    /** O tipo das execucoes que ela cria: o que escolhe o handler do worker. */
    private readonly kind: string = DEFAULT_AGENT_RUN_KIND,
  ) {}

  async createRun(request: CreateAgentRunRequest): Promise<AgentRunRecord> {
    try {
      const { run } = await this.store.enqueueRun({
        userId: request.userId,
        kind: this.kind,
        projectId: request.projectId,
        ...(request.threadId ? { threadId: request.threadId } : {}),
        payload: { prompt: request.prompt },
        ...(request.usage ? { usage: request.usage } : {}),
      });
      return toAgentRunRecord(run);
    } catch (error) {
      if (error instanceof ThreadNotFoundError) throw new NotFoundError("Thread not found");
      throw refusedByLimit(error);
    }
  }

  /**
   * O turno entra pelo caminho da conversa do store (`enqueueTurn`): a chave de concorrencia e a conversa, a de deduplicacao
   * e a chave do cliente (sem ela, um id novo: cada chamada e um turno). O tipo e o da execucao solta, para o mesmo handler a
   * rodar com o mesmo `payload`.
   */
  async createTurn(request: CreateAgentTurnRequest): Promise<AgentRunRecord | undefined> {
    try {
      const { run } = await this.store.enqueueTurn(request.conversationId, {
        userId: request.userId,
        kind: this.kind,
        turnId: request.idempotencyKey ?? randomUUID(),
        payload: { prompt: request.prompt },
        ...(request.usage ? { usage: request.usage } : {}),
      });
      return toAgentRunRecord(run);
    } catch (error) {
      if (error instanceof ConversationNotFoundError) return undefined;
      throw refusedByLimit(error);
    }
  }

  /**
   * A execucao avulsa de um pedido (`entity-edit`, `voice`, `agent-file-edit`): o job tem o tipo dela, que
   * escolhe o handler do worker, e a chave de deduplicacao e a identidade que o cliente deu.
   */
  async enqueueStandaloneRun<K extends StandaloneRunKind>(request: StandaloneRunRequest<K>): Promise<StandaloneRun> {
    const { run, created } = await this.store.enqueueRun({
      userId: request.userId,
      kind: request.kind,
      projectId: request.projectId,
      payload: request.payload,
      dedupeKey: request.dedupeKey,
    });
    return { run: toAgentRunRecord(run), created };
  }

  /**
   * O turno de chat (`chat-turn`) pelo caminho da conversa do store: a conversa nova nasce com a chave da primeira
   * mensagem (repetida, devolve a mesma, sem uma conversa vazia sobrando) e o turno com a identidade dele, os dois na mesma
   * transacao (o pedido sem vaga gratis nao deixa conversa). Um projeto no pedido vale sobre o da conversa.
   */
  async createConversationTurn(request: CreateConversationTurnRequest): Promise<ConversationTurn | undefined> {
    const turn = {
      userId: request.userId,
      turnId: request.turnId,
      payload: request.payload,
      ...(request.usage ? { usage: request.usage } : {}),
    };
    const { conversationId } = request;
    if (conversationId !== undefined && request.projectId !== undefined) {
      if (!(await this.store.conversations.update(conversationId, { projectId: request.projectId }, request.userId))) return undefined;
    }
    try {
      const { run, created } =
        conversationId === undefined
          ? await this.store.openTurn(
              {
                userId: request.userId,
                kind: "chat",
                ...(request.projectId ? { projectId: request.projectId } : {}),
                ...(request.conversationKey ? { externalKey: request.conversationKey } : {}),
                ...(request.conversationMeta ? { meta: request.conversationMeta } : {}),
              },
              turn,
            )
          : await this.store.enqueueTurn(conversationId, turn);
      // So o turno novo muda os metadados da conversa que existe: um reenvio antigo nao desfaz a troca de modelo.
      if (created && conversationId !== undefined && request.conversationMeta) {
        await this.store.conversations.update(conversationId, { meta: request.conversationMeta }, request.userId);
      }
      return { run: toAgentRunRecord(run), conversationId: run.conversationId ?? (conversationId as string), created };
    } catch (error) {
      if (error instanceof ConversationNotFoundError) return undefined;
      throw refusedByLimit(error);
    }
  }

  async getConversation(userId: string, conversationId: string): Promise<AgentConversationRecord | undefined> {
    const conversation = await this.store.conversations.get(conversationId, userId);
    return conversation ? { id: conversation.id, kind: conversation.kind, projectId: conversation.projectId, meta: conversation.meta } : undefined;
  }

  async setRunMeta(userId: string, runId: string, patch: Record<string, unknown>): Promise<AgentRunRecord | undefined> {
    const written = await this.store.runs.setMeta(runId, patch, { userId, allowFinished: true });
    return written ? toAgentRunRecord(written.run) : undefined;
  }

  async listRuns(userId: string, filter: { projectId?: string; limit?: number }): Promise<AgentRunRecord[]> {
    return this.withThreadSituation(userId, await this.store.runs.list(userId, filter));
  }

  async getRun(userId: string, runId: string): Promise<AgentRunRecord | undefined> {
    const run = await this.store.runs.get(runId, userId);
    return run ? (await this.withThreadSituation(userId, [run]))[0] : undefined;
  }

  /**
   * A execucao que terminou leva `meta.situation`, derivada da thread dela na escolha antiga (ADR 0045): quem ainda le a
   * revisao na execucao (Android, desktop, a web antiga) segue funcionando. Quem a guarda e a thread.
   */
  private async withThreadSituation(userId: string, runs: readonly AgentRun[]): Promise<AgentRunRecord[]> {
    const situations = new Map<string, ThreadSituation>();
    for (const threadId of new Set(runs.map((run) => run.threadId))) {
      situations.set(threadId, (await this.store.threads.get(threadId, userId))?.situation ?? "awaiting_review");
    }
    return runs.map((run) => {
      const record = toAgentRunRecord(run);
      // `awaiting_user` leva a situação: o cliente antigo o lê como "concluída" (ADR 0046) e sempre leu a da thread nela.
      if (isOpenAgentRun(run.status)) return record;
      return { ...record, meta: { ...record.meta, situation: taskSituationOfThread(situations.get(run.threadId) ?? "awaiting_review") } };
    });
  }

  async cancelRun(userId: string, runId: string): Promise<CancelAgentRunOutcome | undefined> {
    const result = await this.store.jobs.requestCancel(runId, userId);
    if (result === "not_found") return undefined;
    if (result === "requested") return { outcome: "requested", maxLatencyMs: this.store.cancelPollMs };
    return { outcome: result, maxLatencyMs: 0 };
  }

  async readUpdates(userId: string, runId: string, afterSeq: number, limit: number): Promise<ReadUpdatesResult> {
    const entries = await this.store.log.read(runId, { afterSeq, limit, userId });
    const updates = entries.flatMap((entry) => {
      const update = toUpdate(entry);
      return update ? [update] : [];
    });
    return { updates, cursor: entries.at(-1)?.seq ?? afterSeq, drained: entries.length < limit };
  }

  async updateConversation(userId: string, conversationId: string, update: ConversationUpdate): Promise<boolean> {
    const updated = await this.store.conversations.update(conversationId, update, userId);
    return updated !== undefined;
  }
}

/** Sem vaga gratis, o erro proprio do pedido (`free_limit_reached`, com o usado e o limite); os demais sobem como sao. */
function refusedByLimit(error: unknown): unknown {
  if (!(error instanceof FreeLimitReachedError)) return error;
  const details: Omit<FreeLimitReachedErrorBody, "error"> = { code: FREE_LIMIT_REACHED_CODE, used: error.used, limit: error.limit };
  return new HttpError(
    403,
    `Você já usou os seus ${error.limit} pedidos grátis. Salve a chave de um provedor em Configurações → Provedores para continuar.`,
    { ...details },
  );
}

export function toAgentRunRecord(run: AgentRun): AgentRunRecord {
  // O pedido da pessoa: o `prompt` do agente geral e o `text` do turno do chat, da edicao e da voz (o historico de
  // execucoes titula cada linha por ele).
  const payload = run.payload as { prompt?: unknown; text?: unknown } | null;
  const prompt = typeof payload?.prompt === "string" ? payload.prompt : payload?.text;
  return {
    id: run.id,
    userId: run.userId,
    kind: run.kind,
    status: run.status,
    prompt: typeof prompt === "string" ? prompt : "",
    projectId: run.projectId,
    result: run.result,
    error: run.error,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    phase: run.phase,
    conversationId: run.conversationId,
    threadId: run.threadId,
    meta: run.meta,
  };
}

interface TranscriptMessage {
  role?: string;
  content?: unknown;
  toolName?: string;
  isError?: boolean;
}

/** O texto de um conteudo do pi: uma string ou uma lista de blocos, dos quais so os de texto contam. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap((block: { type?: string; text?: string }) => (block.type === "text" && block.text ? [block.text] : [])).join("");
}

/** O raciocinio da mensagem: os blocos `thinking` com texto, juntos (a assinatura e os blocos ocultos nao saem). */
function thinkingOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((block: { type?: string; thinking?: string }) =>
      block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim() ? [block.thinking.trim()] : [])
    .join("\n\n");
}

/**
 * Uma linha do log do runtime vira uma atualizacao para o cliente. A mensagem da transcricao e reduzida a papel e texto
 * (o prompt do sistema e o resto do formato do pi nao saem); as demais linhas vao como estao. `undefined`: a linha so
 * existe para o runtime retomar a execucao.
 */
function toUpdate(entry: RunLogEntry): AgentRunUpdateRecord | undefined {
  const base = { seq: entry.seq, at: entry.createdAt };
  if (entry.type === "compaction") {
    // O resumo fica no log do runtime (e de la que a retomada o le); o cliente recebe so os tamanhos.
    const { tokensBefore, tokensAfter, trigger } = (entry.payload ?? {}) as Record<string, unknown>;
    return { ...base, type: "compaction", data: { tokensBefore, tokensAfter, trigger } };
  }
  if (entry.type !== "message") return { ...base, type: entry.type, data: entry.payload };
  const message = (entry.payload as { message?: TranscriptMessage } | null)?.message;
  if (!message || message.role === "system") return undefined;
  const toolCalls = Array.isArray(message.content)
    ? message.content.flatMap((block: { type?: string; id?: string; name?: string }) =>
        block.type === "toolCall" ? [{ id: block.id, name: block.name }] : [],
      )
    : [];
  const thinking = message.role === "assistant" ? thinkingOf(message.content) : "";
  return {
    ...base,
    type: "message",
    data: {
      role: message.role === "toolResult" ? "tool" : message.role,
      text: textOf(message.content),
      ...(thinking ? { thinking } : {}),
      ...(toolCalls.length ? { toolCalls } : {}),
      ...(message.role === "toolResult" ? { toolName: message.toolName, isError: message.isError === true } : {}),
    },
  };
}
