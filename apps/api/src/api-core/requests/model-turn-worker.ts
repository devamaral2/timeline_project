import type { AgentTraceDto } from "@repo/contracts";
import { isChatKind, isScheduledRunKind, isTurnAgentStatus } from "../../domain/agent-status";
import type { ClaudeCodeChat } from "../../infrastructure/claude-code/claude-code-agent";
import type { ModelChat, ModelHistoryMessage, ModelReply } from "../../infrastructure/model-agent/model-agent";
import { isRetryableJobError, jobErrorCode } from "../../infrastructure/jobs/jobs.service";
import { holdLease } from "./hold-lease";
import { formatNow, isoNow, TIME_ZONE } from "../agent/time";
import { conversationNote, SCHEDULED_RUN_NOTE, SCHEDULED_TASK_TOOL } from "./conversation-note";
import { requestErrorCode } from "./request-errors";
import type { RequestRecord, RequestStore } from "./request-store";
import type { RequestProgress } from "./request-view";

const PROGRESS_INTERVAL_MS = 400;
/** Quantas trocas anteriores da sessao o modelo recebe: o bastante para seguir o assunto sem pagar a conversa toda. */
const MAX_HISTORY_TURNS = 20;

/** O que o pedido responde quando chega ao modo modelo sem nenhuma chave de provedor neste ambiente. */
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
 * Entrega a mensagem do pedido ao modelo escolhido (ADR 0019), como o `HermesTurnWorker` faz com o Hermes: enquanto
 * ele trabalha, o rastro vai para o progresso do job; quando termina, a resposta e o rastro viram entradas do pedido.
 * Nenhum provedor guarda a conversa, entao as trocas anteriores da sessao vao junto, so o texto: a pergunta e a
 * resposta de cada pedido, em qualquer modo e com qualquer modelo, porque para quem conversa e uma conversa so.
 */
export class ModelTurnWorker {
  constructor(
    private readonly store: RequestStore,
    /** Ausente sem nenhuma chave de provedor: o pedido falha com o aviso, sem tentar de novo. */
    private readonly agent?: ModelChat,
    private readonly clock: () => Date = () => new Date(),
    /** O Claude Code da assinatura (ADR 0037); ausente fora de desenvolvimento ou sem o `claude` com login. */
    private readonly claudeCode?: ClaudeCodeChat,
  ) {}

  async run(
    requestId: string,
    context: { signal: AbortSignal; progress(value: RequestProgress): Promise<void> },
  ): Promise<void> {
    const request = await this.store.find(requestId);
    if (request?.route !== "model" || !isTurnAgentStatus(request.status)) return;
    // Em `running` o Claude Code ja recebeu a mensagem e pode ter agido: o turno que volta da fila nao se repete.
    if (request.model?.provider === "claude_code" && request.status === "running") {
      await this.store.finish(request.id, "failed", { turnId: request.turnId, errorCode: "internal", message: CLAUDE_CODE_INTERRUPTED_MESSAGE });
      return;
    }
    // A execucao agendada ja marcada voltou ao worker (posse vencida): repetir o turno pode refazer o que ele ja
    // gravou pelo MCP (ADR 0036). Termina interrompida, como no Hermes.
    if (isScheduledRunKind(request.kind) && request.mayHaveActed) {
      await this.store.markRunning(request);
      await this.store.finish(request.id, "interrupted", { turnId: request.turnId, errorCode: "unavailable" });
      return;
    }
    await this.store.markStarting(request);
    const claudeCode = request.model?.provider === "claude_code" ? this.claudeCode : undefined;
    if (!request.model || (request.model.provider === "claude_code" ? !claudeCode : !this.agent)) {
      await this.store.finish(request.id, "failed", { turnId: request.turnId, errorCode: "unavailable", message: MODEL_OFF_MESSAGE });
      return;
    }
    // O `claude` roda com as permissoes do dono: o pedido de outra pessoa nao chega a ele, venha de que rota vier.
    if (claudeCode && request.userId !== claudeCode.owner) {
      await this.store.finish(request.id, "failed", { turnId: request.turnId, errorCode: "forbidden", message: CLAUDE_CODE_OWNER_ONLY_MESSAGE });
      return;
    }
    const agent = this.agent;
    const selection = request.model;
    // O Claude Code guarda a conversa na sessao dele: os turnos seguintes a retomam, sem mandar as trocas de novo.
    const history = claudeCode ? [] : await this.historyOf(request);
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
      let reply: ModelReply;
      if (claudeCode) {
        reply = await claudeCode.chat({
          selection,
          text: request.prompt,
          context: `${note}\n${CLAUDE_CODE_IDENTITY(selection.model)}`,
          ...(request.claudeSessionId ? { resume: request.claudeSessionId } : {}),
          signal: context.signal,
          onTrace,
          onSession: (sessionId) => this.store.setClaudeSession(request.id, sessionId),
        });
      } else if (agent) {
        reply = await agent.chat({
          selection,
          text: request.prompt,
          history,
          context: note,
          // Uma rotina nao cria rotinas (ADR 0036): a ferramenta de agendar sai do turno de uma execucao. E o que ela
          // grava pelo MCP nao fica ligado a ela: marcada antes de agir, ela nao e tentada de novo.
          ...(isScheduledRunKind(request.kind)
            ? {
              withheldTools: [SCHEDULED_TASK_TOOL],
              onActing: async () => {
                await holdLease(context, latest ? { trace: latest } : {});
                await this.store.setMayHaveActed(request.id, true);
              },
            }
            : {}),
          signal: context.signal,
          onTrace,
        });
      } else {
        throw new Error(MODEL_OFF_MESSAGE);
      }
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

  /**
   * As trocas que vieram antes deste pedido, so as que tiveram resposta: numa conversa, as dos turnos anteriores da
   * propria tarefa; num pedido antigo, as da sessao ligada por `follow_up`.
   */
  private async historyOf(request: RequestRecord): Promise<ModelHistoryMessage[]> {
    if (isChatKind(request.kind)) {
      const priorTurns = await this.store.priorTurns(request, MAX_HISTORY_TURNS);
      return priorTurns.flatMap((priorTurn): ModelHistoryMessage[] => [
        { role: "user", text: priorTurn.prompt },
        { role: "assistant", text: priorTurn.answer },
      ]);
    }
    const sessionId = request.sessionId;
    if (!sessionId) return [];
    const turns = await this.store.sessionTurns(request.userId, sessionId, MAX_HISTORY_TURNS + 1);
    return turns
      .filter((turn) => turn.id < request.id && turn.prompt && turn.answer)
      .slice(-MAX_HISTORY_TURNS)
      .flatMap((turn): ModelHistoryMessage[] => [
        { role: "user", text: turn.prompt },
        { role: "assistant", text: turn.answer ?? "" },
      ]);
  }
}
