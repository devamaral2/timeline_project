import { AdminOnlyModelError, type ReserveUsage } from "@repo/agents/catalog";
import { type AgentRun, type AgentsStore, ConversationNotFoundError, DEFAULT_TURN_KIND, OpenRunLimitError } from "@repo/agents/store";
import { continuationTurnId, voidedRequestDetail } from "@repo/contracts/external-writes";
import { isOpenAgentRun } from "@repo/contracts";
import { type AgentRunPayload, parseAgentRunPayload } from "@repo/contracts/agent-runs";
import type { ExternalWriteRequest, ExternalWriteRequestStore } from "@repo/domain";
import type { LogSink } from "@repo/runtime";
import { maskSecrets } from "@repo/sanitizer";
import { ASK_USER_META_KEY } from "../chat-turn/ask-user/ask-user";

/**
 * A conversa continua sozinha depois da decisao (spec #569, ADR 0095): quando a execucao que pediu ja acabou e todos os pedidos
 * dela terminaram, o worker abre um turno novo, que le os resultados no `app.db` na hora de rodar. A identidade do turno sai da
 * execucao que pediu, entao decisoes simultaneas, duas rodadas ou a queda antes de marcar abrem um so.
 */

/** O texto do turno: e o que o historico da conversa mostra como o pedido dele, e por isso nao afirma autorizacao nenhuma. */
export const CONTINUATION_TEXT = "Continuação automática depois da decisão nos pedidos de aprovação.";

export interface ContinuationOptions {
  requests: Pick<ExternalWriteRequestStore, "listToContinue" | "markContinued">;
  store: Pick<AgentsStore, "runs" | "enqueueTurn" | "closeAwaiting">;
  /** O registro de uso do turno: ele chama um modelo, como qualquer outro (spec #436). */
  reserve: ReserveUsage;
  logger: LogSink;
  clock?: () => Date;
}

export function createContinuations({ requests, store, reserve, logger, clock = () => new Date() }: ContinuationOptions): () => Promise<void> {
  async function open(run: AgentRun, conversationId: string): Promise<void> {
    const asked = parseAgentRunPayload(DEFAULT_TURN_KIND, run.payload)?.data as AgentRunPayload<"chat-turn"> | undefined;
    const model = asked?.model;
    const usage = await reserve({ userId: run.userId, model, claudeCode: model?.provider === "claude_code" }).catch((error: unknown) => {
      // Quem deixou de administrar segue no modelo padrao dele.
      if (error instanceof AdminOnlyModelError) return reserve({ userId: run.userId });
      throw error;
    });
    const payload: AgentRunPayload<"chat-turn"> = { text: CONTINUATION_TEXT, route: asked?.route ?? "steps", ...(model ? { model } : {}), continues: run.id };
    await store.enqueueTurn(conversationId, {
      userId: run.userId,
      turnId: continuationTurnId(run.id),
      payload,
      usage,
      closes: run.id,
      refuseOverFreeLimit: true,
    });
  }

  async function resume(userId: string, runId: string, decided: boolean): Promise<boolean> {
    const run = await store.runs.get(runId, userId);
    // Ainda pedindo: a continuacao espera o turno acabar.
    if (run && isOpenAgentRun(run.status)) return false;
    if (!run || voidedRequestDetail(run.status) || !run.conversationId || run.kind !== DEFAULT_TURN_KIND) return true;
    if (!decided) {
      // Tudo venceu sem resposta: nada a contar ao modelo. A execucao so deixa de aguardar, a menos que tambem tenha perguntado.
      if (!run.meta[ASK_USER_META_KEY]) await store.closeAwaiting(run.id, userId);
      return true;
    }
    try {
      await open(run, run.conversationId);
    } catch (error) {
      if (error instanceof ConversationNotFoundError) return true;
      // A pessoa esta no teto de execucoes abertas: a proxima rodada tenta de novo.
      if (error instanceof OpenRunLimitError) return false;
      throw error;
    }
    return true;
  }

  return async () => {
    const turns = new Map<string, ExternalWriteRequest[]>();
    for (const request of await requests.listToContinue()) {
      const key = JSON.stringify([request.userId, request.runId]);
      turns.set(key, [...(turns.get(key) ?? []), request]);
    }
    for (const [first, ...rest] of turns.values()) {
      const { userId, runId } = first as ExternalWriteRequest;
      const decided = [first, ...rest].some((request) => request?.decidedAt !== undefined);
      try {
        if (await resume(userId, runId, decided)) await requests.markContinued({ userId, runId, now: clock() });
      } catch (error) {
        logger.warn(`escrita aprovada: a continuação não abriu: ${maskSecrets(error instanceof Error ? error.message : String(error))}`);
      }
    }
  };
}
