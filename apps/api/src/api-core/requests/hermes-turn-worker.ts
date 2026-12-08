import type { AgentTraceDto } from "@repo/contracts";
import { isChatKind, isScheduledRunKind, isTurnAgentStatus } from "../../domain/agent-status";
import { hermesSessionId, HermesRunInterruptedError, isNotDelivered, type HermesChat } from "../../infrastructure/hermes/hermes.client";
import { isRetryableJobError, jobErrorCode } from "../../infrastructure/jobs/jobs.service";
import { holdLease } from "./hold-lease";
import { conversationNote, SCHEDULED_RUN_NOTE } from "./conversation-note";
import { requestErrorCode } from "./request-errors";
import type { RequestStore } from "./request-store";
import type { RequestProgress } from "./request-view";

const PROGRESS_INTERVAL_MS = 400;

/** O que o pedido responde quando chega ao Hermes com ele desligado (`AI_AUTOMATION`): pelo `/hermes` ou pelo fallback. */
export const HERMES_OFF_MESSAGE = "O Hermes está desligado neste ambiente (AI_AUTOMATION), e só ele atende o que os agentes da agenda não reconhecem.";

/** O que responde a execucao agendada de quem nao e o dono das ferramentas do Hermes. */
export const HERMES_OTHER_OWNER_MESSAGE = "Esta execução precisa do Hermes, que neste ambiente age na conta de outra pessoa. Escreva a instrução como algo que o assistente faz sozinho: consultar, criar ou alterar na sua agenda.";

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
    /** `MCP_OWNER_USER_ID`: de quem sao as ferramentas que o Hermes usa. Ausente, nada e conferido. */
    private readonly mcpOwner?: string,
  ) {}

  async run(
    requestId: string,
    context: { signal: AbortSignal; progress(value: RequestProgress): Promise<void> },
  ): Promise<void> {
    const request = await this.store.find(requestId);
    if (request?.route !== "hermes" || !isTurnAgentStatus(request.status)) return;
    await this.store.markStarting(request);
    const scheduledRun = isScheduledRunKind(request.kind);
    // A execucao que volta a fila ja marcada pode ter sido entregue por uma tentativa anterior do job (um lease vencido,
    // uma conexao derrubada depois do envio): entrega-la de novo poderia repetir o que o Hermes fez (ADR 0036).
    if (scheduledRun && request.mayHaveActed) {
      await this.store.markRunning(request);
      await this.store.finish(request.id, "interrupted", { turnId: request.turnId, errorCode: "unavailable" });
      return;
    }
    if (!this.hermes) {
      await this.store.finish(request.id, "failed", { turnId: request.turnId, errorCode: "unavailable", message: HERMES_OFF_MESSAGE });
      return;
    }
    // Sem sessao e repetida sozinha, a execucao de outra pessoa nao vai a um Hermes que age na conta do dono (ADR 0019).
    if (scheduledRun && this.mcpOwner !== undefined && request.userId !== this.mcpOwner) {
      await this.store.finish(request.id, "failed", { turnId: request.turnId, errorCode: "forbidden", message: HERMES_OTHER_OWNER_MESSAGE });
      return;
    }
    const hermes = this.hermes;
    await this.store.markRunning(request);
    // O que o Hermes grava pelo MCP nao fica ligado a execucao: ela e marcada antes de o turno sair, para valer mesmo
    // que o processo caia no meio, e a marca so volta atras se ele comprovadamente nao chegou (ADR 0036).
    if (scheduledRun) {
      await holdLease(context);
      await this.store.setMayHaveActed(request.id, true);
    }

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
      if (scheduledRun && isNotDelivered(error)) await this.store.setMayHaveActed(request.id, false);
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
