import { randomUUID } from "node:crypto";
import { MACHINE_FOLDERS_WAIT_SECONDS, type MachineFolderAnswer, type MachineFolderOrder } from "@repo/contracts";

/** Quantos pedidos de pasta um computador tem esperando de uma vez: a pessoa navega uma pasta por vez, mais do que isto e engano. */
export const MAX_WAITING_FOLDER_REQUESTS = 8;

type Asked = { kind: "folders"; path: string } | { kind: "link_folder"; path: string; projectId: string; replace: boolean };
interface Waiting {
  order: MachineFolderOrder;
  settle(answer: MachineFolderAnswer | undefined): void;
}

/**
 * Os pedidos de pasta que esperam o computador (ADR 0098), so na memoria do processo: o nome de uma pasta da pessoa nunca vai ao banco.
 * O pedido vive enquanto quem pediu espera; depois disso o poll nao o entrega mais e a resposta que chegar atrasada nao acha ninguem.
 */
export class MachineFolderRequests {
  private readonly waiting = new Map<string, Map<string, Waiting>>();

  constructor(private readonly waitMs: number = MACHINE_FOLDERS_WAIT_SECONDS * 1000) {}

  /** Pede e espera. `undefined` quando o computador nao responde a tempo; `"busy"` quando ja ha pedidos demais esperando. */
  async ask(userId: string, machineId: string, asked: Asked, wake: () => void): Promise<MachineFolderAnswer | "busy" | undefined> {
    const key = keyOf(userId, machineId);
    const queue = this.waiting.get(key) ?? new Map<string, Waiting>();
    if (queue.size >= MAX_WAITING_FOLDER_REQUESTS) return "busy";
    this.waiting.set(key, queue);
    const id = randomUUID();
    return new Promise((resolve) => {
      const settle = (answer: MachineFolderAnswer | undefined) => {
        clearTimeout(timer);
        queue.delete(id);
        if (queue.size === 0 && this.waiting.get(key) === queue) this.waiting.delete(key);
        resolve(answer);
      };
      const timer = setTimeout(() => settle(undefined), this.waitMs);
      queue.set(id, { order: { id, ...asked }, settle });
      wake();
    });
  }

  /** Os que o poll do computador entrega: todos os que ainda esperam, de novo a cada poll, ate a resposta. */
  pending(userId: string, machineId: string): MachineFolderOrder[] {
    return [...(this.waiting.get(keyOf(userId, machineId))?.values() ?? [])].map(({ order }) => order);
  }

  /** A resposta do app. `false` quando ninguem espera por ela (venceu, ja foi respondida ou e de outra pessoa) ou ela e de outro tipo de pedido. */
  answer(userId: string, machineId: string, requestId: string, answer: MachineFolderAnswer): boolean {
    const found = this.waiting.get(keyOf(userId, machineId))?.get(requestId);
    if (!found) return false;
    if (answer.result !== "refused" && (answer.result === "folders") !== (found.order.kind === "folders")) return false;
    found.settle(answer);
    return true;
  }
}

const keyOf = (userId: string, machineId: string): string => `${userId}\u0000${machineId}`;
