import type { ComputerPowerState } from "@repo/contracts/computer-power";
import { computerPowerStateSchema } from "@repo/contracts/computer-power";
import { workerAuthorization } from "../auth-internal/worker-authorization";

/** Como o computador esta, com o endereco dele quando ligado: e o unico lugar de onde o worker o tira. */
export type ComputerAnswer = ComputerPowerState & { address?: string };

export interface ComputerClient {
  /** Registra ou renova o uso e pede o computador ligado. Com `retry`, o que nao ligou e tentado na hora. */
  use(userId: string, useId: string, options?: { retry?: boolean; signal?: AbortSignal }): Promise<ComputerAnswer>;
  /** O uso acabou. */
  release(userId: string, useId: string): Promise<void>;
}

export interface ComputerClientOptions {
  /** A porta interna do auth (`AUTH_INTERNAL_URL`). */
  url: string;
  /** `AUTH_CREDENTIAL_FILE` (ADR 0069). */
  credentialFile?: string;
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
}

export function createComputerClient(options: ComputerClientOptions): ComputerClient {
  const { fetch: request = fetch, requestTimeoutMs = 5_000, credentialFile } = options;
  const base = options.url.replace(/\/+$/, "");

  async function post(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    const limit = AbortSignal.timeout(requestTimeoutMs);
    const response = await request(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(await workerAuthorization(credentialFile)) },
      body: JSON.stringify(body),
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    });
    if (!response.ok) throw new Error(`O auth respondeu ${response.status} ao pedido do computador.`);
    return response;
  }

  return {
    async use(userId, useId, { retry, signal } = {}) {
      const body = (await (await post("/internal/computers/uses", { userId, useId, ...(retry ? { retry } : {}) }, signal)).json()) as { address?: unknown };
      const state = computerPowerStateSchema.parse(body);
      return { ...state, ...(typeof body.address === "string" && body.address ? { address: body.address } : {}) };
    },
    async release(userId, useId) {
      await post("/internal/computers/uses/release", { userId, useId });
    },
  };
}
