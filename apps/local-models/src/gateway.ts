import type { LocalChatReport, MachineOrder, MachineOrderAcceptance, MachineReport, MachineReportResult } from "@repo/contracts";
import { LOCAL_MODELS_ROUTE_PREFIX, MACHINE_PAIR_PATH, type PairedMachineDto } from "@repo/contracts/device-key";

/** A resposta que nao e a esperada; `status` 0 quando nem houve resposta. */
export class GatewayError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "GatewayError";
  }
}

const REQUEST_MS = 30_000;
/** A espera por ordens acaba sozinha em cerca de 25 s; passado disto, a conexao morreu. */
const ORDERS_MS = 60_000;

/** O endereco do servidor: HTTPS, ou HTTP so neste computador (desenvolvimento). */
export function gatewayAddress(value: string): string {
  const url = new URL(value);
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !local) || url.username || url.password) throw new Error("O endereço do servidor não é seguro.");
  return url.origin;
}

async function answered(response: Response): Promise<Response> {
  if (response.ok) return response;
  const body = (await response.text().catch(() => "")).slice(0, 300);
  throw new GatewayError(response.status, `HTTP ${response.status} ${body}`);
}

const send = async (url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<Response> => {
  const limit = AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, { ...init, redirect: "error", signal: signal ? AbortSignal.any([signal, limit]) : limit }).catch((error: Error) => {
    throw new GatewayError(0, error.message);
  });
  return answered(response);
};

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Troca o codigo que a pessoa copiou do web pela chave deste computador. */
export async function pairMachine(gateway: string, input: { code: string; machineId: string; name: string }): Promise<string> {
  const response = await send(`${gateway}${MACHINE_PAIR_PATH}`, json("POST", input), REQUEST_MS);
  return ((await response.json()) as PairedMachineDto).key;
}

/** O servidor, com a chave deste computador: ela so abre as rotas dele (ADR 0098). */
export class Gateway {
  private readonly base: string;

  constructor(gateway: string, private readonly key: string, machineId: string) {
    this.base = `${gateway}/${LOCAL_MODELS_ROUTE_PREFIX}/${machineId}`;
  }

  async report(report: MachineReport): Promise<MachineReportResult> {
    return (await (await this.call("", json("PUT", report), REQUEST_MS)).json()) as MachineReportResult;
  }

  /** As ordens que esperam; a resposta e um SSE que acaba sozinho, vazio ou na primeira leva. */
  async orders(signal: AbortSignal): Promise<MachineOrder[]> {
    const text = await (await this.call("/orders", { headers: { accept: "text/event-stream" } }, ORDERS_MS, signal)).text().catch((error: Error) => {
      throw new GatewayError(0, error.message);
    });
    return text.split("\n").filter((line) => line.startsWith("data:")).map((line) => JSON.parse(line.slice(5)) as MachineOrder);
  }

  async accept(orderId: number): Promise<MachineOrderAcceptance> {
    return (await (await this.call(`/orders/${orderId}/accept`, { method: "POST" }, REQUEST_MS)).json()) as MachineOrderAcceptance;
  }

  async reportTurn(sessionId: string, report: LocalChatReport): Promise<void> {
    await (await this.call(`/sessions/${encodeURIComponent(sessionId)}`, json("PUT", report), REQUEST_MS)).body?.cancel();
  }

  private call(path: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
    return send(`${this.base}${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${this.key}` } }, timeoutMs, signal);
  }
}
