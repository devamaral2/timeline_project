import type { AgentTraceDto } from "@repo/contracts";
import { isChatKind, isScheduledRunKind, isTurnAgentStatus } from "../../domain/agent-status";
import { hermesSessionId, HermesRunInterruptedError, isNotDelivered, type HermesChat } from "../../infrastructure/hermes/hermes.client";
import { isRetryableJobError, jobErrorCode } from "../../infrastructure/jobs/jobs.service";
import { conversationNote, SCHEDULED_RUN_NOTE } from "./conversation-note";
import { requestErrorCode } from "./request-errors";
import type { RequestStore } from "./request-store";
import type { RequestProgress } from "./request-view";

const PROGRESS_INTERVAL_MS = 400;

/** O que o pedido responde quando chega ao Hermes com ele desligado (`AI_AUTOMATION`): pelo `/hermes` ou pelo fallback. */
export const HERMES_OFF_MESSAGE = "O Hermes está desligado neste ambiente (AI_AUTOMATION), e só ele atende o que os agentes da agenda não reconhecem.";

/**
 * Entrega a mensagem do pedido ao Hermes (ADR 004). Enquanto ele trabalha, o rastro vai para o progresso do job,
 * que e passageiro; quando termina, a resposta e o rastro viram entradas do pedido e sobrevivem ao job. A sessao
 * do Hermes e a conversa (o id da tarefa `chat`): cada turno segue o mesmo assunto e a mesma memoria. Num pedido
 * antigo, ligado por `follow_up`, e a do primeiro pedido. Chegam aqui o
 * `/hermes` do chat e o fallback do pedido por passos (`RequestStore.handToHermes`).
 */
export class HermesTurnWorker {
  constructor(
    private readonly store: RequestStore,
    /** Ausente com o Hermes desligado (`AI_AUTOMATION`): o pedido falha com o aviso, sem tentar de novo. */
    private readonly hermes?: HermesChat,
  ) {}

  async run(
    requestId: string,
    context: { signal: AbortSignal; progress(value: RequestProgress): Promise<void> },
  ): Promise<void> {
    const request = await this.store.find(requestId);
    if (request?.route !== "hermes" || !isTurnAgentStatus(request.status)) return;
    await this.store.markStarting(request);
    if (!this.hermes) {
      await this.store.finish(request.id, "failed", { turnId: request.turnId, errorCode: "unavailable", message: HERMES_OFF_MESSAGE });
      return;
    }
    const hermes = this.hermes;
    await this.store.markRunning(request);
    // O que o Hermes grava pelo MCP nao fica ligado a execucao: ela e marcada antes de o turno sair, para valer mesmo
    // que o processo caia no meio, e a marca so volta atras se ele comprovadamente nao chegou (ADR 0036).
    const scheduledRun = isScheduledRunKind(request.kind);
    const markedBefore = request.mayHaveActed === true;
    if (scheduledRun) await this.store.setMayHaveActed(request.id, true);

    // Cada mudanca e uma escrita no banco: so uma por intervalo; o fim grava o rastro completo.
    let lastWrite = 0;
    let writes: Promise<unknown> = Promise.resolve();
    let latest: AgentTraceDto | undefined;
    try {
      const reply = await hermes.chat({
        text: request.prompt,
        ...(isChatKind(request.kind) ? { context: conversationNote(request.id) } : {}),
        ...(scheduledRun ? { context: SCHEDULED_RUN_NOTE } : {}),
        sessionId: hermesSessionId(request.userId, isChatKind(request.kind) ? request.id : request.sessionId ?? request.id),
        signal: context.signal,
        onTrace: (trace) => {
          latest = trace;
          const now = Date.now();
          if (now - lastWrite < PROGRESS_INTERVAL_MS) return;
          lastWrite = now;
          writes = writes.then(() => context.progress({ trace })).catch(() => {});
        },
      });
      await writes;
      await this.store.finish(request.id, "completed", { turnId: request.turnId, message: reply.text, trace: reply.trace });
    } catch (error) {
      await writes;
      // A marca de uma tentativa anterior do job continua: so a desta, que nao chegou, sai.
      if (scheduledRun && !markedBefore && isNotDelivered(error)) await this.store.setMayHaveActed(request.id, false);
      // Cancelado ou ainda com tentativa na fila: quem decide o fim do pedido nao e esta execucao.
      if (context.signal.aborted || isRetryableJobError(error)) throw error;
      // O Hermes devolveu a execucao como cancelada ou interrompida: o pedido nao falhou, foi interrompido.
      await this.store.finish(request.id, error instanceof HermesRunInterruptedError ? "interrupted" : "failed", {
        turnId: request.turnId, errorCode: requestErrorCode(jobErrorCode(error)), ...(latest ? { trace: latest } : {}),
      });
      throw error;
    }
  }
}
