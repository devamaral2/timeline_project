import type { AgentRun, AgentConversation, AgentsStore, AgentThread, RunLogEntry } from "@repo/agents/store";
import { isOpenAgentRun, type RequestScheduledTaskDto } from "@repo/contracts";
import type { CompatAgent, CompatConversation, CompatRun, CompatUpdate, RequestSource } from "./ports";

const PAGE = 500;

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
 * Uma linha do log vira uma atualizacao no vocabulario da API: a mensagem da transcricao e reduzida a papel e texto (o do
 * sistema e o resto do formato do pi nao saem) e as demais vao como estao. E a mesma regra de `GET
 * /api/agent-runs/:id/updates` (`AgentsStoreRuntimeClient`); quando as duas leituras passarem pelo mesmo cliente, esta
 * copia sai. `undefined`: a linha so existe para o runtime retomar a execucao.
 */
export function toCompatUpdate(entry: RunLogEntry): CompatUpdate | undefined {
  const base = { seq: entry.seq, at: entry.createdAt };
  if (entry.type === "compaction") {
    // O resumo fica no log do runtime (a retomada o le de la); o cliente recebe so os tamanhos.
    const { tokensBefore, tokensAfter, trigger } = (entry.payload ?? {}) as Record<string, unknown>;
    return { ...base, type: "compaction", data: { tokensBefore, tokensAfter, trigger } };
  }
  if (entry.type !== "message") return { ...base, type: entry.type, data: entry.payload };
  const message = (entry.payload as { message?: TranscriptMessage } | null)?.message;
  if (!message || message.role === "system") return undefined;
  const toolCalls = Array.isArray(message.content)
    ? message.content.flatMap((block: { type?: string; id?: string; name?: string }) =>
      block.type === "toolCall" ? [{ id: block.id, name: block.name }] : [])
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

function toConversation(conversation: AgentConversation, thread: AgentThread | undefined): CompatConversation {
  return { ...conversation, threadSituation: thread?.situation ?? "awaiting_review" };
}

/**
 * O `RequestSource` sobre o `agents.db`: as conversas, as execucoes (com o cancelamento pedido e o id do turno, que moram
 * no job) e o log. Fica fora do modelo de leitura de proposito (o modelo so conhece as portas); S22a pode move-lo para onde
 * a composicao ja abre o `AgentsStore`.
 */
export class AgentsStoreRequestSource implements RequestSource {
  constructor(private readonly store: AgentsStore) {}

  async getConversation(userId: string, id: string): Promise<CompatConversation | undefined> {
    const conversation = await this.store.conversations.get(id, userId);
    return conversation ? toConversation(conversation, await this.store.threads.get(id, userId)) : undefined;
  }

  async getRun(userId: string, id: string): Promise<CompatRun | undefined> {
    const run = await this.store.runs.get(id, userId);
    return run ? this.toRun(run) : undefined;
  }

  async turnsOf(userId: string, conversationId: string, limit = 1000): Promise<CompatRun[]> {
    const recent = await this.store.runs.list(userId, { conversationId, order: "desc", limit });
    return Promise.all(recent.reverse().map((run) => this.toRun(run)));
  }

  async lastTurnOf(userId: string, conversationId: string): Promise<CompatRun | undefined> {
    const [run] = await this.store.runs.list(userId, { conversationId, order: "desc", limit: 1 });
    return run ? this.toRun(run) : undefined;
  }

  async listConversations(userId: string, limit: number): Promise<CompatConversation[]> {
    const conversations = await this.store.conversations.list(userId, { limit });
    return Promise.all(conversations.map(async (conversation) => toConversation(conversation, await this.store.threads.get(conversation.id, userId))));
  }

  async listStandaloneRuns(userId: string, kinds: readonly string[], limit: number): Promise<CompatRun[]> {
    const perKind = await Promise.all(kinds.map((kind) => this.store.runs.list(userId, { kind, limit })));
    // So a execucao que abre a propria thread e um pedido; a que outra causou (o calculo do alimento) e da thread de origem.
    const runs = perKind.flat().filter((run) => run.conversationId === null && run.threadId === run.id);
    return Promise.all(runs.map((run) => this.toRun(run)));
  }

  async readUpdates(userId: string, runId: string, options: { maxEntries?: number } = {}): Promise<CompatUpdate[]> {
    const updates: CompatUpdate[] = [];
    const max = options.maxEntries ?? Number.POSITIVE_INFINITY;
    let read = 0;
    let afterSeq = 0;
    for (;;) {
      const page = Math.min(PAGE, max - read);
      if (page <= 0) return updates;
      const entries = await this.store.log.read(runId, { afterSeq, limit: page, userId });
      read += entries.length;
      for (const entry of entries) {
        const update = toCompatUpdate(entry);
        if (update) updates.push(update);
      }
      if (entries.length < page) return updates;
      afterSeq = entries[entries.length - 1]?.seq ?? afterSeq;
    }
  }

  async getAgent(userId: string, agentId: string): Promise<CompatAgent | undefined> {
    const agent = await this.store.agents.get(agentId, userId);
    return agent ? { id: agent.id, name: agent.name, config: agent.config } : undefined;
  }

  async scheduledTasksCreatedBy(userId: string, runId: string): Promise<RequestScheduledTaskDto[]> {
    const created = await this.store.schedules.createdByRun(userId, runId);
    return created.map(({ agentId, name, enabled }) => ({ id: agentId, name, awaitingActivation: !enabled }));
  }

  private async toRun(run: AgentRun): Promise<CompatRun> {
    const job = await this.store.jobs.forRun(run.id);
    const metaTurn = run.meta.turnId;
    const thread = await this.store.threads.get(run.threadId, run.userId);
    return {
      id: run.id,
      userId: run.userId,
      kind: run.kind,
      status: run.status,
      phase: run.phase,
      conversationId: run.conversationId,
      threadId: run.threadId,
      threadSituation: thread?.situation ?? "awaiting_review",
      projectId: run.projectId,
      agentId: run.agentId,
      payload: run.payload,
      meta: run.meta,
      result: run.result,
      error: run.error,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      finishedAt: run.finishedAt,
      turnId: typeof metaTurn === "string" && metaTurn ? metaTurn : (job?.dedupeKey ?? null),
      cancelRequested: job?.cancelRequested === true && isOpenAgentRun(run.status),
    };
  }
}
