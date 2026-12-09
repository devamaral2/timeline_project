import type { AgentTraceDto } from "@repo/contracts";
import { isChatKind, isScheduledRunKind, isTurnAgentStatus } from "../../domain/agent-status";
import type { ClaudeCodeChat } from "../../infrastructure/claude-code/claude-code-agent";
import type { ModelReply } from "../../infrastructure/model-agent/model-agent";
import { isRetryableJobError, jobErrorCode } from "../../infrastructure/jobs/jobs.service";
import { newOrderedId } from "../../infrastructure/persistence/requests/request-rows";
import { formatNow, isoNow, TIME_ZONE } from "../agent/time";
import { conversationNote, SCHEDULED_RUN_NOTE } from "./conversation-note";
import { requestErrorCode } from "./request-errors";
import type { RequestStore } from "./request-store";
import type { RequestProgress } from "./request-view";

const PROGRESS_INTERVAL_MS = 400;

/** O que o pedido responde quando chega ao modo modelo sem o agente geral (ou o Claude Code) neste ambiente. */
export const MODEL_OFF_MESSAGE = "O modo modelo está desligado neste ambiente.";

/**
 * O turno do Claude Code que ja estava rodando quando o job voltou para a fila (a API reiniciou no meio): repetir
 * refaria os comandos e as edicoes que ele ja fez.
 */
export const CLAUDE_CODE_INTERRUPTED_MESSAGE =
  "O turno parou no meio (a API reiniciou) e não foi repetido, para o Claude Code não refazer o que já fez. Mande de novo se quiser continuar.";

/** O pedido de outra pessoa que chega ao Claude Code da assinatura: o `claude` desta maquina so atende o dono. */
export const CLAUDE_CODE_OWNER_ONLY_MESSAGE = "O Claude Code da assinatura só atende o dono desta máquina.";

/** Quem responde, junto do contexto: sem isso o modelo nao sabe que roda pelo Claude Code da assinatura. */
const CLAUDE_CODE_IDENTITY = (model: string) =>
  `Você é o Claude Code da máquina do dono, pela assinatura do Claude, com o modelo ${model === "default" ? "padrão do Claude Code" : model}.`;

/**
 * O modo modelo (ADR 0019): o turno vai ao modelo que a pessoa escolheu. Com `anthropic`, `openai`, `openrouter` ou `opencode_go` ele e
 * o agente geral (pi, ADR 0038) no provedor, no modelo e no esforco da conversa: o worker so entrega o turno a um passo
 * `geral`, que a conversa acompanha como qualquer outro passo (a previa do que gravou, o rastro, a sessao do pi). O
 * Claude Code da assinatura (ADR 0037) continua por aqui, pelo SDK dele: enquanto ele trabalha, o rastro vai para o
 * progresso do job; quando termina, a resposta e o rastro viram entradas do pedido.
 */
export class ModelTurnWorker {
  private readonly clock: () => Date;

  constructor(
    private readonly store: RequestStore,
    private readonly options: {
      /** Os agentes de perfil (pi) estao ligados: o modo modelo dos provedores com chave e o agente geral. */
      general?: boolean;
      /** O Claude Code da assinatura (ADR 0037); ausente fora de desenvolvimento ou sem o `claude` com login. */
      claudeCode?: ClaudeCodeChat;
      clock?: () => Date;
    } = {},
  ) {
    this.clock = options.clock ?? (() => new Date());
  }

  async run(
    requestId: string,
    context: { signal: AbortSignal; progress(value: RequestProgress): Promise<void> },
  ): Promise<void> {
    const request = await this.store.find(requestId);
    if (request?.route !== "model" || !isTurnAgentStatus(request.status)) return;
    const selection = request.model;
    // Os provedores do pi: o turno e do agente geral. Sem ele neste ambiente, ou sem escolha, o pedido termina com o aviso.
    if (selection && selection.provider !== "claude_code" && this.options.general) {
      await this.store.beginSteps(request, [{ id: newOrderedId(), agent: "geral", expected: "many" }]);
      return;
    }
    // Em `running` o Claude Code ja recebeu a mensagem e pode ter agido: o turno que volta da fila nao se repete.
    if (selection?.provider === "claude_code" && request.status === "running") {
      await this.store.finish(request.id, "failed", { turnId: request.turnId, errorCode: "internal", message: CLAUDE_CODE_INTERRUPTED_MESSAGE });
      return;
    }
    await this.store.markStarting(request);
    const claudeCode = selection?.provider === "claude_code" ? this.options.claudeCode : undefined;
    if (!selection || !claudeCode) {
      await this.store.finish(request.id, "failed", { turnId: request.turnId, errorCode: "unavailable", message: MODEL_OFF_MESSAGE });
      return;
    }
    // O `claude` roda com as permissoes do dono: o pedido de outra pessoa nao chega a ele, venha de que rota vier.
    if (request.userId !== claudeCode.owner) {
      await this.store.finish(request.id, "failed", { turnId: request.turnId, errorCode: "forbidden", message: CLAUDE_CODE_OWNER_ONLY_MESSAGE });
      return;
    }
    const now = this.clock();
    await this.store.markRunning(request);

    // Cada mudanca e uma escrita no banco: so uma por intervalo; o fim grava o rastro completo.
    let lastWrite = 0;
    let writes: Promise<unknown> = Promise.resolve();
    let latest: AgentTraceDto | undefined;
    const onTrace = (trace: AgentTraceDto) => {
      latest = trace;
      const at = Date.now();
      if (at - lastWrite < PROGRESS_INTERVAL_MS) return;
      lastWrite = at;
      writes = writes.then(() => context.progress({ trace })).catch(() => {});
    };
    const note = [
      `Agora: ${formatNow(now)} (${isoNow(now)}, fuso ${TIME_ZONE}).`,
      ...(isChatKind(request.kind) ? [conversationNote(request.id)] : []),
      ...(isScheduledRunKind(request.kind) ? [SCHEDULED_RUN_NOTE] : []),
    ].join("\n");
    try {
      // O Claude Code guarda a conversa na sessao dele: os turnos seguintes a retomam, sem mandar as trocas de novo.
      const reply: ModelReply = await claudeCode.chat({
        selection,
        text: request.prompt,
        context: `${note}\n${CLAUDE_CODE_IDENTITY(selection.model)}`,
        ...(request.claudeSessionId ? { resume: request.claudeSessionId } : {}),
        signal: context.signal,
        onTrace,
        onSession: (sessionId) => this.store.setClaudeSession(request.id, sessionId),
      });
      await writes;
      await this.store.finish(request.id, "completed", { turnId: request.turnId, message: reply.text, trace: reply.trace });
    } catch (error) {
      await writes;
      // Cancelado ou ainda com tentativa na fila: quem decide o fim do pedido nao e esta execucao.
      if (context.signal.aborted || isRetryableJobError(error)) throw error;
      await this.store.finish(request.id, "failed", {
        turnId: request.turnId, errorCode: requestErrorCode(jobErrorCode(error)), ...(latest ? { trace: latest } : {}),
      });
      throw error;
    }
  }
}
