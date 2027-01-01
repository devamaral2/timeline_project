import { MACHINE_ID_PATTERN, MACHINE_ORDERS_WAIT_SECONDS } from "@repo/contracts";
import { MachineNotFoundError, type MachineStore } from "@repo/domain";
import { BadRequestError, NotFoundError } from "../../common/http-errors";
import type { ApiStreamFrame } from "../../http/api-route";
import { MachineFolderRequests } from "./machine-folder-requests";
import { MachineGenerationsUseCase } from "./machine-generations.usecase";
import { MachineOrderWaiters } from "./machine-order-waiters";

/** De quanto em quanto tempo o poll rele o banco enquanto espera: o worker, em outro processo, grava a geracao e nao tem como acorda-lo. */
const RECHECK_MS = 250;
/** O sinal de vida no stream, para o gateway e os proxies nao fecharem a conexao parada. */
const KEEP_ALIVE_MS = 10_000;

export interface MachineOrdersOptions {
  /** O que o poll espera por ordem, em ms; so o teste muda. */
  waitMs?: number;
  recheckMs?: number;
  /** Os pedidos de pasta (ADR 0102). */
  folders?: MachineFolderRequests;
  /** O que o agente pede aos modelos do computador (ADR 0107). */
  generations?: MachineGenerationsUseCase;
}

/** O que espera o app do computador, entregue pelo long poll dele. */
export class MachineOrdersUseCase {
  readonly waiters = new MachineOrderWaiters();
  private readonly waitMs: number;
  private readonly recheckMs: number;
  private readonly folders: MachineFolderRequests;
  private readonly generations: MachineGenerationsUseCase;

  constructor(
    private readonly machines: Pick<MachineStore, "list">,
    options: MachineOrdersOptions = {},
  ) {
    this.waitMs = options.waitMs ?? MACHINE_ORDERS_WAIT_SECONDS * 1000;
    this.recheckMs = options.recheckMs ?? RECHECK_MS;
    this.folders = options.folders ?? new MachineFolderRequests();
    this.generations = options.generations ?? new MachineGenerationsUseCase();
  }

  /**
   * `GET /api/ai/machines/:machineId/orders`: acaba na primeira leva de ordens ou depois de `waitMs` sem nenhuma; um poll novo do mesmo
   * computador acaba com este na hora. Uma ordem volta no poll seguinte ate o app responde-la ou pega-la.
   */
  async orderFrames(userId: string, machineId: string, signal: AbortSignal): Promise<AsyncIterable<ApiStreamFrame>> {
    if (!MACHINE_ID_PATTERN.test(machineId)) throw new BadRequestError("O id do computador não é válido.");
    if (!(await this.machines.list(userId)).some((machine) => machine.id === machineId)) throw new NotFoundError(new MachineNotFoundError().message);
    // O poll entra na lista antes da primeira leitura: uma ordem feita no meio acorda a espera e nao se perde.
    const waiter = this.waiters.register(userId, machineId);
    const self = this;
    return (async function* frames(): AsyncGenerator<ApiStreamFrame> {
      try {
        const deadline = Date.now() + self.waitMs;
        let lastBeat = Date.now();
        while (!signal.aborted && !waiter.isSuperseded) {
          const pending = [...self.folders.pending(userId, machineId), ...(await self.generations.pending(userId, machineId))];
          if (pending.length > 0) {
            for (const order of pending) yield { id: order.id, data: order };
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
}
