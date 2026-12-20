import type { Clock } from "../../common/clock";
import type { BoxController } from "./box-controller.client";
import type { UserBoxRequestRepository } from "./user-box-requests.repository";

export interface UserBoxDispatcherOptions {
  requests: Pick<UserBoxRequestRepository, "pending" | "markDelivered" | "markFailed" | "requeueAll">;
  controller: BoxController;
  clock: Clock;
  /** De quanto em quanto tempo olha os pedidos pendentes. Padrao: 5 s. */
  intervalMs?: number;
  /** Quanto um pedido que falhou espera antes de voltar. Padrao: 30 s. */
  retryAfterMs?: number;
  /** Quantos pedidos por rodada. Padrao: 20. */
  batch?: number;
  log?: (message: string) => void;
}

/**
 * Entrega ao apps/box-controller o pedido de box de cada usuario (ADR 0057): no ar para quem esta ativo ou convidado, pausado
 * para quem foi suspenso ou desativado. O pedido mora no banco do auth desde a transacao que criou o usuario ou mudou o status dele,
 * entao uma queda do auth ou do controlador nao perde nada: o que nao foi entregue volta na proxima rodada. Na subida
 * (`start`) todos os pedidos reabrem, e o usuario sem box ganha um. O controlador aplica o box idempotente.
 */
export class UserBoxDispatcher {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<number> | undefined;

  constructor(private readonly options: UserBoxDispatcherOptions) {}

  /** Uma rodada: entrega os pendentes, um por vez. Devolve quantos foram entregues. Nunca lanca. */
  runOnce(): Promise<number> {
    this.running ??= this.deliver().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async deliver(): Promise<number> {
    const { requests, controller, clock } = this.options;
    let delivered = 0;
    let pending: Awaited<ReturnType<typeof requests.pending>>;
    try {
      pending = await requests.pending(clock.now(), this.options.retryAfterMs ?? 30_000, this.options.batch ?? 20);
    } catch (error) {
      this.options.log?.(`[user-box] nao leu os pedidos: ${error instanceof Error ? error.message : String(error)}`);
      return 0;
    }
    for (const { userId, state } of pending) {
      try {
        await controller.requestBox(userId, state);
        await requests.markDelivered(userId, clock.now());
        delivered += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.options.log?.(`[user-box] o box de um usuario nao foi pedido ainda: ${message}`);
        await requests.markFailed(userId, clock.now(), message).catch(() => undefined);
      }
    }
    return delivered;
  }

  /** Na subida: reabre todos os pedidos e comeca a rodar de `intervalMs` em `intervalMs`, sem segurar o processo vivo. */
  start(): void {
    if (this.timer) return;
    void this.options.requests
      .requeueAll()
      .catch((error: unknown) => this.options.log?.(`[user-box] nao reabriu os pedidos: ${error instanceof Error ? error.message : String(error)}`))
      .then(() => this.runOnce());
    this.timer = setInterval(() => void this.runOnce(), this.options.intervalMs ?? 5_000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }
}
