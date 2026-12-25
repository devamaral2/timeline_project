/**
 * As ordens que a pessoa da ao app do computador, de longe (spec #524, ADR 0093): rodar um turno de conversa com um modelo local e
 * parar o turno que o computador aceitou. A API grava a ordem e o app a le por long poll; o "sim" (`accept`) e uma transicao
 * atomica `pending -> accepted` que so vale dentro da validade (`MACHINE_ORDER_VALID_SECONDS`), de modo que uma ordem vencida ou
 * cancelada nunca roda, e uma ordem aceita nunca roda de novo. A validade conta-se na leitura: nao ha varredor.
 */
import { MACHINE_ORDER_VALID_SECONDS, type MachineDto, type MachineOrder } from "@repo/contracts";
import { MachineNotFoundError, MachineTurnError } from "../errors/machine.errors";
import type { MachineStore } from "../ports/machine-store";
import type { StoredOrder } from "../ports/machine-order-store";
import { listMachines } from "./machines";

/** Quanto tempo a linha de uma ordem fica depois de nascer: o reenvio do mesmo id dentro disso nunca roda o turno de novo. */
export const MACHINE_ORDER_RETENTION_DAYS = 7;

/** As ordens feitas a partir daqui ainda valem. */
export function orderValidFrom(now: Date): Date {
  return new Date(now.getTime() - MACHINE_ORDER_VALID_SECONDS * 1000);
}

/** As linhas anteriores a isto saem ao entrar uma nova. */
export function orderPurgeBefore(now: Date): Date {
  return new Date(now.getTime() - MACHINE_ORDER_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * O computador da pessoa a quem se pode mandar um turno com o modelo: ele existe (`MachineNotFoundError`, igual ao que e de outra
 * pessoa), esta ligado (`machine_offline`) e relatou o modelo `ready` (`model_not_ready`).
 */
export async function machineForTurn(store: MachineStore, userId: string, machineId: string, modelId: string, now: Date): Promise<MachineDto> {
  const machine = (await listMachines(store, userId, now)).find((entry) => entry.id === machineId);
  if (!machine) throw new MachineNotFoundError();
  if (!machine.online) throw new MachineTurnError("machine_offline");
  if (machine.models.find((model) => model.id === modelId)?.state !== "ready") throw new MachineTurnError("model_not_ready");
  return machine;
}

/** A ordem como o app a le. Uma ordem de turno sem mensagem (ja aceita, cancelada ou vencida) nao e entregue: quem pergunta so pede as pendentes. */
export function orderView(order: StoredOrder): MachineOrder | undefined {
  if (order.kind === "stop") return { id: order.seq, kind: "stop", turnId: order.turnId, sessionId: order.sessionId };
  if (order.message === null || order.modelId === null || order.projectId === null) return undefined;
  return {
    id: order.seq, kind: "turn", turnId: order.turnId, sessionId: order.sessionId, modelId: order.modelId, message: order.message,
    projectId: order.projectId, resume: order.resume,
  };
}
