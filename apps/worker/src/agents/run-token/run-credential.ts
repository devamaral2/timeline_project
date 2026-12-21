import { RunFailedError } from "@repo/agents";
import { isNetworkError } from "../general-agent/capabilities/mcp-http";
import { RunTokenRefusedError, type RunTokenIssuer, type RunTokenLease, type RunTokenRequest } from "./run-token-issuer";

/**
 * A credencial de uma execucao para um destino (ADR 0061): o token por execucao do auth, lido a cada pedido, e o que encerra a
 * execucao quando o auth recusa a pessoa. Quem abre fecha (`close`) e junta `refused` ao sinal da execucao.
 */

/** O motivo com que a execucao termina quando o auth deixa de emitir o token dela. */
export const RUN_USER_INACTIVE_MESSAGE = "A execução parou: a conta desta pessoa não está mais ativa.";

export interface RunCredential {
  /** O token valido agora. */
  token(): Promise<string>;
  /** O destino recusou o token: pede outro ao auth. Se a pessoa deixou de estar ativa, lanca o motivo e aborta `refused`. */
  renew(): Promise<void>;
  /** Aborta quando o auth recusa a pessoa; a razao e um `RunFailedError` sem nova tentativa, com o motivo para a tela. */
  readonly refused: AbortSignal;
  close(): void;
}

export function openRunCredential(issuer: RunTokenIssuer, request: RunTokenRequest, options: { signal?: AbortSignal } = {}): RunCredential {
  const refusal = new AbortController();
  const refuse = () => {
    if (!refusal.signal.aborted) refusal.abort(new RunFailedError(RUN_USER_INACTIVE_MESSAGE, false));
  };
  const open = (): RunTokenLease => {
    const lease = issuer.lease(request, options);
    lease.refused.addEventListener("abort", refuse, { once: true });
    return lease;
  };
  const read = async (lease: RunTokenLease): Promise<string> => {
    try {
      return await lease.token();
    } catch (error) {
      if (!(error instanceof RunTokenRefusedError)) throw error;
      refuse();
      throw refusal.signal.reason;
    }
  };

  let current = open();
  let renewing: Promise<void> | undefined;
  let closed = false;

  return {
    refused: refusal.signal,
    token: () => read(current),
    renew() {
      // Um arrendamento novo pede ao auth agora, e e ele que confere a pessoa de novo.
      renewing ??= (async () => {
        if (closed) return;
        const next = open();
        try {
          await read(next);
        } catch (error) {
          next.close();
          throw error;
        }
        if (closed) return next.close();
        current.close();
        current = next;
      })().finally(() => {
        renewing = undefined;
      });
      return renewing;
    },
    close() {
      closed = true;
      current.close();
    },
  };
}

/** As respostas que dizem "tente de novo": o auth ou o que esta atras dele fora do ar por um instante. */
const TRANSIENT_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504]);

export interface RunFetchOptions {
  fetch?: typeof fetch;
  /** A primeira espera (dobra a cada falha, ate `maxRetryMs`) e a soma das esperas antes de desistir do pedido. */
  retryMs?: number;
  maxRetryMs?: number;
  windowMs?: number;
}

const pause = (ms: number, signal: AbortSignal | null | undefined): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error);
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });

/**
 * O `fetch` de quem fala com um destino usando a credencial: cada pedido leva o token daquela hora, um 401 pede outro ao auth uma
 * vez, e uma queda curta atrasa o pedido em vez de falhar. Repetir e seguro porque toda escrita leva a chave de idempotencia da
 * chamada: o destino devolve o que a primeira fez.
 */
export function fetchWithRunCredential(credential: RunCredential, options: RunFetchOptions = {}): typeof fetch {
  const { fetch: send = fetch, retryMs = 250, maxRetryMs = 5_000, windowMs = 30_000 } = options;
  return async (input, init) => {
    let renewed = false;
    let waited = 0;
    let delay = retryMs;
    for (;;) {
      const headers = new Headers(init?.headers);
      headers.set("authorization", `Bearer ${await credential.token()}`);
      const retriable = waited + delay <= windowMs;
      try {
        const response = await send(input, { ...init, headers });
        if (response.status === 401 && !renewed) {
          renewed = true;
          await response.body?.cancel();
          await credential.renew();
          continue;
        }
        if (!TRANSIENT_STATUSES.has(response.status) || !retriable) return response;
        await response.body?.cancel();
      } catch (error) {
        if (init?.signal?.aborted || !retriable || !isNetworkError(error)) throw error;
      }
      await pause(delay, init?.signal);
      waited += delay;
      delay = Math.min(maxRetryMs, delay * 2);
    }
  };
}
