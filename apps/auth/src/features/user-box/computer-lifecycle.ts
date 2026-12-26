import type { Clock } from "../../common/clock";
import type { BoxController } from "./box-controller.client";
import type { ComputerUseKind, ComputerUseRepository } from "./computer-uses.repository";
import type { UserBoxRequestRepository } from "./user-box-requests.repository";
import type { ComputerRecord, UserComputerRepository } from "./user-computers.repository";

export interface ComputerLifecycleOptions {
  requests: UserBoxRequestRepository;
  computers: UserComputerRepository;
  uses: ComputerUseRepository;
  controller: BoxController;
  clock: Clock;
  /** `AGENT_BOX_MAX_AWAKE`: quantos computadores podem estar ligados ao mesmo tempo. */
  maxAwake: number;
  /** `AGENT_BOX_SLEEP_AFTER_MINUTES`: quanto sem uso ate pausar. Padrao: 30 min. */
  sleepAfterMs?: number;
  /** Quanto um uso vale sem ser renovado. Padrao: 2 min. */
  useTtlMs?: number;
  /** De quanto em quanto tempo olha o que esta pendente. Padrao: 5 s. */
  intervalMs?: number;
  /** Quanto o que falhou espera antes de voltar. Padrao: 30 s. */
  retryAfterMs?: number;
  /** Quantos pedidos de cada tipo por rodada. Padrao: 20. */
  batch?: number;
  log?: (message: string) => void;
}

export type ComputerStatus = ComputerRecord & { max: number };

/** Quem usa o computador renova o uso a cada `COMPUTER_LEASE_RENEW_MS`; sem isso ele vence em `COMPUTER_LEASE_TTL_MS`. */
export const COMPUTER_LEASE_TTL_MS = 2 * 60_000;
export const COMPUTER_LEASE_RENEW_MS = 30_000;
export const DEFAULT_SLEEP_AFTER_MS = 30 * 60_000;

/**
 * O ciclo de vida do computador de cada pessoa (ADR 0064). O estado mora no banco do auth, e daqui saem para o box-controller o que
 * esta pendente: apagar quem foi apagado, desligar, garantir que existe e acordar quem tem vaga. Uma operacao por pessoa de cada
 * vez, e um acordar demorado nao segura os outros. Uma queda do auth ou do controlador nao perde nada: o que nao foi confirmado
 * continua pendente no banco.
 */
export class ComputerLifecycle {
  private readonly busy = new Map<string, Promise<void>>();
  private planning: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;
  /** A ultima revisao que o controlador anunciou. */
  private revision: string | undefined;

  constructor(private readonly options: ComputerLifecycleOptions) {}

  /** Pede o computador ligado. Responde como ele ficou agora (ligando ou esperando vaga); nada para quem nao existe. */
  async wake(userId: string): Promise<ComputerStatus | undefined> {
    await this.options.computers.requestWake(userId, this.options.clock.now());
    await this.tick();
    return this.status(userId);
  }

  /**
   * Registra ou renova o uso de uma execucao ou de uma tela e pede o computador ligado. Enquanto o uso vive, o computador nao
   * pausa. Com `retry`, o acordar que falhou e tentado na hora.
   */
  async use(userId: string, useId: string, kind: ComputerUseKind, options: { retry?: boolean } = {}): Promise<ComputerStatus | undefined> {
    const { computers, uses, clock } = this.options;
    const now = clock.now();
    await uses.renew({ userId, useId, kind }, new Date(now.getTime() + (this.options.useTtlMs ?? COMPUTER_LEASE_TTL_MS)), now);
    if (options.retry) await computers.retryNow(userId, now);
    return this.wake(userId);
  }

  /** O uso acabou: o computador dorme depois do prazo, se ninguem mais o usar. */
  async release(userId: string, useId: string): Promise<void> {
    await this.options.uses.end(userId, useId, this.options.clock.now());
    await this.tick();
  }

  /** Pede o computador desligado; o disco fica. */
  async pause(userId: string): Promise<void> {
    await this.options.computers.requestPause(userId, this.options.clock.now());
    await this.tick();
  }

  async status(userId: string): Promise<ComputerStatus | undefined> {
    const record = await this.options.computers.find(userId);
    return record ? { ...record, max: this.options.maxAwake } : undefined;
  }

  /** Na subida: reabre o "garantir que existe" de todos. Nao acorda nem desliga ninguem. */
  reopen(): Promise<void> {
    return this.options.requests.requeueAll();
  }

  /**
   * O controlador subiu com outra imagem ou outro limite: reabre o "garantir que existe" de todos, para chegar a quem ja tem
   * computador. A primeira revisao vista so e guardada: a subida do auth ja reaplica. Nunca lanca.
   */
  async checkRevision(): Promise<void> {
    try {
      const seen = await this.options.controller.revision();
      if (this.stopped) return;
      if (this.revision !== undefined && seen !== this.revision) await this.reopen();
      this.revision = seen;
    } catch (error) {
      this.log(`nao leu a revisao dos computadores: ${messageOf(error)}`);
    }
  }

  /** Uma rodada: comeca o que esta pendente para quem esta livre, sem esperar o controlador. Nunca lanca. */
  tick(): Promise<void> {
    this.planning = this.planning.then(() => this.plan()).catch((error: unknown) => this.log(`nao leu o que esta pendente: ${messageOf(error)}`));
    return this.planning;
  }

  /** Roda ate nao haver nada em andamento. */
  async settle(): Promise<void> {
    void this.tick();
    for (;;) {
      const planned = this.planning;
      await planned;
      if (this.busy.size === 0 && planned === this.planning) return;
      await Promise.all(this.busy.values());
    }
  }

  start(): void {
    if (this.timer) return;
    void this.reopen()
      .catch((error: unknown) => this.log(`nao reabriu os pedidos: ${messageOf(error)}`))
      .then(() => this.checkRevision())
      .then(() => this.tick());
    this.timer = setInterval(() => void this.checkRevision().then(() => this.tick()), this.options.intervalMs ?? 5_000);
    this.timer.unref();
  }

  /** Para de rodar. Nao espera as chamadas em andamento: o que elas fariam continua pendente no banco para a proxima subida. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.planning;
  }

  private async plan(): Promise<void> {
    if (this.stopped) return;
    const { requests, computers, controller, clock } = this.options;
    const batch = this.options.batch ?? 20;
    const retryAfterMs = this.options.retryAfterMs ?? 30_000;
    const retryBefore = new Date(clock.now().getTime() - retryAfterMs);

    await this.options.uses.sweep(clock.now(), new Date(clock.now().getTime() - (this.options.sleepAfterMs ?? DEFAULT_SLEEP_AFTER_MS)));

    for (const userId of await computers.pendingDeletions(retryBefore, batch)) {
      this.run(userId, {
        call: () => controller.delete(userId),
        done: () => computers.deleteSucceeded(userId),
        failed: (error) => computers.operationFailed(userId, error, clock.now()),
      });
    }
    for (const userId of await computers.pendingPauses(retryBefore, batch)) {
      this.run(userId, {
        call: () => controller.pause(userId),
        done: () => computers.pauseSucceeded(userId, clock.now()),
        failed: (error) => computers.operationFailed(userId, error, clock.now()),
      });
    }
    for (const userId of await requests.pending(clock.now(), retryAfterMs, batch)) {
      this.run(userId, {
        call: () => controller.ensure(userId),
        done: async (computer) => {
          await computers.recordEnsured(userId, computer, clock.now());
          await requests.markDelivered(userId, clock.now());
        },
        failed: (error) => requests.markFailed(userId, clock.now(), error),
      });
    }
    await computers.admit(clock.now(), this.options.maxAwake);
    for (const userId of await computers.pendingWakes(this.options.maxAwake)) {
      this.run(userId, {
        call: () => controller.wake(userId),
        done: ({ address }) => computers.wakeSucceeded(userId, address, clock.now()),
        failed: (error) => computers.wakeFailed(userId, new Date(clock.now().getTime() + retryAfterMs), error, clock.now()),
      });
    }
  }

  private run<T>(userId: string, operation: { call(): Promise<T>; done(result: T): Promise<void>; failed(error: string): Promise<void> }): void {
    if (this.busy.has(userId)) return;
    const work = async () => {
      let result: T;
      try {
        result = await operation.call();
      } catch (error) {
        if (this.stopped) return;
        this.log(`o computador de um usuario nao foi atendido ainda: ${messageOf(error)}`);
        await operation.failed(messageOf(error));
        return;
      }
      if (!this.stopped) await operation.done(result);
    };
    this.busy.set(
      userId,
      work()
        .catch((error: unknown) => this.log(`nao gravou o estado: ${messageOf(error)}`))
        .finally(() => {
          this.busy.delete(userId);
          // O que terminou pode ter aberto uma vaga ou liberado a proxima operacao da mesma pessoa.
          if (!this.stopped) void this.tick();
        }),
    );
  }

  private log(message: string): void {
    this.options.log?.(`[user-box] ${message}`);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
