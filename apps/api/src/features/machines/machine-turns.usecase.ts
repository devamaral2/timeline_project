import { createHash } from "node:crypto";
import {
  MACHINE_ID_PATTERN, MACHINE_ORDER_FAILURE_TEXTS, MACHINE_ORDERS_WAIT_SECONDS, type LocalChatReport, type MachineOrder, type MachineOrderAcceptance,
  type LocalChatReportResult, type MachineTurnAccepted,
} from "@repo/contracts";
import { localModelCatalogItems } from "@repo/contracts/local-models";
import { localChatReportSchema, machineTurnInputSchema } from "@repo/contracts/schemas";
import {
  MachineError, MachineNotFoundError, MachineTurnError, machineForTurn, orderPurgeBefore, orderValidFrom, orderView, type MachineOrderStore, type MachineStore,
  type StoredOrder,
} from "@repo/domain";
import { redactLocalChatReport } from "../../api-core/local-chat/local-chat-redaction";
import type { LocalChats } from "../../api-core/local-chat/local-chats";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import type { RemoteTurnStopper } from "../../api-core/requests/remote-turn-stopper";
import { BadRequestError, HttpError, NotFoundError } from "../../common/http-errors";
import type { ApiStreamFrame } from "../../http/api-route";
import { MachineOrderWaiters } from "./machine-order-waiters";

/** De quanto em quanto tempo o poll relê o banco enquanto espera: o que cobre uma ordem gravada por outro processo. */
const RECHECK_MS = 3000;
/** O sinal de vida no stream, para o gateway e os proxies nao fecharem a conexao parada. */
const KEEP_ALIVE_MS = 10_000;

export interface MachineTurnsOptions {
  clock?: () => Date;
  /** O que o poll espera por ordem, em ms; so o teste muda. */
  waitMs?: number;
  recheckMs?: number;
}

const hashOf = (parts: readonly (string | null)[]): string => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/**
 * O turno pedido de longe ao computador da pessoa (spec #524, ADR 0093). A API grava o turno aberto na conversa local (o mesmo
 * que o relato do app grava, ADR 0032) e a ordem no `app.db`; o app a le por long poll, aceita e so entao roda. A API nunca fala com o
 * computador por conta propria, nunca roda nem baixa modelo.
 */
export class MachineTurnsUseCase implements RemoteTurnStopper {
  readonly waiters = new MachineOrderWaiters();
  private readonly clock: () => Date;
  private readonly waitMs: number;
  private readonly recheckMs: number;

  constructor(
    private readonly machines: MachineStore,
    private readonly orders: MachineOrderStore,
    private readonly chats: LocalChats,
    private readonly defaultProjectId: (userId: string) => Promise<string>,
    options: MachineTurnsOptions = {},
  ) {
    this.clock = options.clock ?? (() => new Date());
    this.waitMs = options.waitMs ?? MACHINE_ORDERS_WAIT_SECONDS * 1000;
    this.recheckMs = options.recheckMs ?? RECHECK_MS;
  }

  /** `POST /api/ai/machines/:machineId/turns`. */
  async send(userId: string, machineId: string, body: unknown): Promise<MachineTurnAccepted> {
    if (!MACHINE_ID_PATTERN.test(machineId)) throw new BadRequestError("O id do computador não é válido.");
    const input = machineTurnInputSchema.safeParse(body);
    // Mensagem fixa: a do validador cita os nomes de campo que vieram no corpo.
    if (!input.success) throw new BadRequestError("Mensagem para o computador inválida.");
    const { id: turnId, modelId, sessionId, projectId } = input.data;
    // Como toda rota que cria pedido (#448): o dado sensivel e recusado antes de ler ou gravar qualquer coisa.
    // A pessoa avisada pode enviar mesmo assim: a ordem leva a mensagem inteira ao computador dela, e a conversa a guarda com a marca.
    const { allowSensitive } = input.data;
    if (!allowSensitive) refuseSensitiveData(input.data.message);
    // O texto entra na conversa e na ordem sem os segredos conhecidos: a mesma regra do relato do app.
    const message = this.redacted(machineId, turnId, input.data.message);
    const ordered = allowSensitive ? input.data.message : message;
    const requestHash = hashOf([machineId, modelId, projectId ?? null, sessionId ?? null, ordered]);
    const now = this.clock();

    return this.answer(async () => {
      const again = await this.orders.findTurn(userId, turnId);
      if (again) {
        if (again.requestHash !== requestHash) throw new MachineTurnError("turn_id_reused");
        return { requestId: again.conversationId, turnId, created: false };
      }
      const machine = await machineForTurn(this.machines, userId, machineId, modelId, now);

      let localSessionId = turnId;
      let targetProject = projectId;
      if (sessionId) {
        const state = await this.chats.conversationOf({ userId, conversationId: sessionId });
        if (!state || state.program !== "local-model") throw new NotFoundError("Conversation not found");
        if (state.machineId !== machineId) throw new MachineTurnError("conversation_elsewhere");
        // O turno aberto que e o proprio envio (uma tentativa que parou no meio) segue; o de outra mensagem barra.
        if (state.openTurn && state.openTurn.id !== turnId) throw new MachineTurnError("turn_open");
        localSessionId = state.sessionId;
        targetProject = state.projectId ?? undefined;
      }
      targetProject ??= await this.defaultProjectId(userId);
      const modelName = localModelCatalogItems().find((item) => item.id === modelId)?.name ?? machine.models.find((model) => model.id === modelId)?.name ?? modelId;

      const report: LocalChatReport = {
        program: "local-model", machineId, ...(sessionId ? {} : { projectId: targetProject }),
        turns: [{ id: turnId, message, status: "preparing", model: modelName }],
      };
      const reported = await this.chats.report({ userId, sessionId: localSessionId, report });
      const stored = await this.orders.enqueueTurn(
        userId,
        { machineId, turnId, sessionId: localSessionId, conversationId: reported.taskId, modelId, projectId: targetProject, message: ordered, resume: Boolean(sessionId), requestHash },
        now,
        orderPurgeBefore(now),
      );
      if (!stored.found) {
        // O computador saiu da lista entre a conferencia e a ordem: o turno aberto nao pode ficar esperando quem nao existe.
        await this.chats.closeTurn({ userId, conversationId: reported.taskId, turnId, status: "failed", text: MACHINE_ORDER_FAILURE_TEXTS.expired });
        throw new MachineNotFoundError();
      }
      if (stored.created) this.waiters.wake(userId, machineId);
      return { requestId: stored.order.conversationId, turnId, created: stored.created };
    });
  }

  /**
   * `GET /api/ai/machines/:machineId/orders`: as ordens que esperam o computador. Acaba na primeira leva de ordens ou depois de
   * `waitMs` sem nenhuma; um poll novo do mesmo computador acaba com este na hora. Uma ordem entregue aqui volta a ser entregue
   * no poll seguinte ate o app aceitar (o "sim" e que a tira da fila).
   */
  async orderFrames(userId: string, machineId: string, signal: AbortSignal): Promise<AsyncIterable<ApiStreamFrame>> {
    if (!MACHINE_ID_PATTERN.test(machineId)) throw new BadRequestError("O id do computador não é válido.");
    if (!(await this.machines.list(userId)).some((machine) => machine.id === machineId)) throw new NotFoundError(new MachineNotFoundError().message);
    // O poll entra na lista antes da primeira leitura do banco: uma ordem gravada no meio acorda a espera e nao se perde.
    const waiter = this.waiters.register(userId, machineId);
    const self = this;
    return (async function* frames(): AsyncGenerator<ApiStreamFrame> {
      try {
        const deadline = Date.now() + self.waitMs;
        let lastBeat = Date.now();
        while (!signal.aborted && !waiter.isSuperseded) {
          const now = self.clock();
          await self.closeExpired(userId, machineId, now);
          const pending = (await self.orders.pending(userId, machineId, orderValidFrom(now))).map((order) => orderView(order)).filter((order): order is MachineOrder => order !== undefined);
          if (pending.length > 0) {
            for (const order of pending) yield { id: String(order.id), data: order };
            return;
          }
          if (Date.now() >= deadline) return;
          await waiter.sleep(Math.min(self.recheckMs, Math.max(1, deadline - Date.now())), signal);
          if (Date.now() - lastBeat >= KEEP_ALIVE_MS) {
            lastBeat = Date.now();
            yield { comment: "keep-alive" };
          }
        }
      } finally {
        waiter.close();
      }
    })();
  }

  /** `POST /api/ai/machines/:machineId/orders/:orderId/accept`: o "sim" que a API da uma vez so; sem ele o app nao roda. */
  async accept(userId: string, machineId: string, orderId: string): Promise<MachineOrderAcceptance> {
    if (!MACHINE_ID_PATTERN.test(machineId)) throw new BadRequestError("O id do computador não é válido.");
    if (!/^[1-9][0-9]{0,15}$/.test(orderId)) throw new BadRequestError("O número da ordem não é válido.");
    const now = this.clock();
    const outcome = await this.orders.accept(userId, machineId, Number(orderId), orderValidFrom(now), now);
    if (outcome.kind === "accepted") return { accepted: true };
    // A ordem que nao vai rodar fecha o turno que ela abriu, com o motivo: quem ja o fechou (a parada) nao muda.
    if (outcome.order?.kind === "turn" && outcome.reason !== "unknown") await this.closeUnrun(userId, outcome.order, outcome.reason);
    return { accepted: false, reason: outcome.reason };
  }

  /**
   * `PUT /api/local-models/:machineId/sessions/:sessionId`: o programa dos modelos relata a resposta (ADR 0098). Ele so escreve nos turnos
   * que a pessoa pediu a este computador e que ele aceitou, na conversa deles: nao cria conversa nem mexe na de outro computador.
   */
  async reportTurn(userId: string, machineId: string, sessionId: string, body: unknown): Promise<LocalChatReportResult> {
    const parsed = localChatReportSchema.safeParse(body);
    if (!parsed.success || parsed.data.program !== "local-model" || parsed.data.machineId !== machineId) throw new BadRequestError("Relato da conversa inválido.");
    for (const turn of parsed.data.turns) {
      const order = await this.orders.findTurn(userId, turn.id);
      if (order?.machineId !== machineId || order.sessionId !== sessionId || order.state !== "accepted") throw new NotFoundError("Turn not found");
    }
    return this.chats.report({ userId, sessionId, report: redactLocalChatReport(parsed.data) });
  }

  /**
   * Parar de longe o turno aberto de uma conversa `local-model`. `not_remote` quando o turno nao foi pedido daqui (nasceu no app
   * do computador, que o cancela por la); `nothing` quando nao ha turno aberto. A API fecha o turno na hora, com o texto ja escrito, e
   * manda a ordem de parar se o computador ja o tinha aceitado.
   */
  async stop(userId: string, conversationId: string): Promise<"stopped" | "nothing" | "not_remote"> {
    const state = await this.chats.conversationOf({ userId, conversationId });
    if (!state || state.program !== "local-model") return "not_remote";
    if (!state.openTurn) return "nothing";
    const order = await this.orders.findTurn(userId, state.openTurn.id);
    if (!order) return "not_remote";
    const outcome = await this.orders.stop(userId, state.openTurn.id, this.clock());
    await this.chats.closeTurn({
      userId, conversationId, turnId: state.openTurn.id, status: "cancelled",
      ...(outcome.kind === "cancelled_before_start" ? { text: MACHINE_ORDER_FAILURE_TEXTS.cancelled } : {}),
    });
    if (outcome.kind !== "none") this.waiters.wake(userId, order.machineId);
    return "stopped";
  }

  /** As ordens de turno que venceram sem o "sim": o turno de cada uma fecha como falho, com o motivo dito. */
  private async closeExpired(userId: string, machineId: string, now: Date): Promise<void> {
    for (const order of await this.orders.expire(userId, machineId, orderValidFrom(now), now)) await this.closeUnrun(userId, order, "expired");
  }

  private async closeUnrun(userId: string, order: StoredOrder, reason: "expired" | "cancelled"): Promise<void> {
    await this.chats.closeTurn({
      userId, conversationId: order.conversationId, turnId: order.turnId, status: reason === "cancelled" ? "cancelled" : "failed", text: MACHINE_ORDER_FAILURE_TEXTS[reason],
    });
  }

  private redacted(machineId: string, turnId: string, message: string): string {
    const report: LocalChatReport = { program: "local-model", machineId, turns: [{ id: turnId, message, status: "preparing" }] };
    return redactLocalChatReport(report).turns[0]?.message ?? message;
  }

  /** Os erros do dominio como a resposta os diz: o `code` e o que a tela traduz. */
  private async answer<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof MachineNotFoundError) throw new NotFoundError(error.message);
      if (error instanceof MachineTurnError || error instanceof MachineError) throw new HttpError(409, error.message, { code: error.code });
      throw error;
    }
  }
}
