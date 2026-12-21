import { readFile } from "node:fs/promises";
import { RunFailedError } from "@repo/agents";
import type { RunTokenDestination } from "@repo/runtime/auth-run-token";
import type { RunTokenRole } from "@repo/runtime/run-token";

/**
 * O cliente do token por execucao que o auth emite (ADR 0061). O worker abre um arrendamento (`lease`) ao comecar a execucao: ele
 * pede o token, renova antes do fim e para quando a execucao acaba (`close` ou o `signal` dela). Quem usa o token o le na hora de
 * cada chamada (`token()`), nunca o guarda. O token nao entra em log, em atualizacao da execucao nem em mensagem de erro.
 */

/** O caminho da emissao na porta interna do auth. */
const RUN_TOKEN_PATH = "/internal/run-tokens";

export interface RunTokenRequest {
  userId: string;
  runId: string;
  projectId: string | null;
  role: RunTokenRole;
  destination: RunTokenDestination;
}

/** O motivo com que a execucao termina quando o auth deixa de emitir o token dela. */
export const RUN_USER_INACTIVE_MESSAGE = "A execução parou: a conta desta pessoa não está mais ativa.";

/** O auth recusou a pessoa (suspensa, desativada ou inexistente): a execucao para, sem nova tentativa. */
export class RunTokenRefusedError extends RunFailedError {
  readonly reason = "user_inactive";
  constructor() {
    super(RUN_USER_INACTIVE_MESSAGE, false);
    this.name = "RunTokenRefusedError";
  }
}

/** O auth recusou o proprio pedido (endereco errado, formato): tentar de novo nao muda. */
export class RunTokenIssuerError extends Error {
  constructor(readonly status: number) {
    super(`O auth recusou o pedido do token da execucao (HTTP ${status}).`);
    this.name = "RunTokenIssuerError";
  }
}

/** O auth nao respondeu dentro da espera: uma falha passageira; a proxima chamada tenta de novo. */
export class RunTokenUnavailableError extends Error {
  constructor() {
    super("O auth nao emitiu o token da execucao a tempo.");
    this.name = "RunTokenUnavailableError";
  }
}

export interface RunTokenLease {
  /** O token valido agora; espera a renovacao quando o atual ja venceu. */
  token(): Promise<string>;
  /** Aborta quando o auth recusa a pessoa; a razao e o `RunTokenRefusedError`. */
  readonly refused: AbortSignal;
  /** Para de renovar. Idempotente. */
  close(): void;
}

export interface RunTokenIssuer {
  lease(request: RunTokenRequest, options?: { signal?: AbortSignal }): RunTokenLease;
}

export interface RunTokenIssuerOptions {
  /** A porta interna do auth (`AUTH_INTERNAL_URL`). */
  url: string;
  /**
   * O arquivo da credencial de conta de servico do Kubernetes (`AUTH_CREDENTIAL_FILE`, ADR 0069): o worker o le a cada pedido,
   * entao a renovacao do kubelet vale sem reiniciar o worker. Sem ele (desenvolvimento), vale o chamador local do auth.
   */
  credentialFile?: string;
  fetch?: typeof fetch;
  /** O relogio e o agendamento; os testes os trocam. `setTimer` devolve como desarmar. */
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => () => void;
  /** A espera antes da primeira nova tentativa e o teto dela (dobra a cada falha). */
  retryMs?: number;
  maxRetryMs?: number;
  /** Quanto `token()` espera o auth voltar antes de desistir daquela chamada. */
  waitMs?: number;
  requestTimeoutMs?: number;
}

const defaultTimer = (run: () => void, ms: number): (() => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export function createRunTokenIssuer(options: RunTokenIssuerOptions): RunTokenIssuer {
  const {
    fetch: request = fetch,
    now = Date.now,
    setTimer = defaultTimer,
    retryMs = 250,
    maxRetryMs = 5_000,
    waitMs = 60_000,
    requestTimeoutMs = 5_000,
    credentialFile,
  } = options;
  const endpoint = `${options.url.replace(/\/+$/, "")}${RUN_TOKEN_PATH}`;

  /** Um pedido. Nenhum erro daqui carrega o corpo da resposta. */
  async function issue(body: RunTokenRequest, closed: AbortSignal): Promise<{ token: string; expiresIn: number }> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (credentialFile !== undefined) {
      // A credencial e lida a cada pedido: o volume projetado e trocado pelo kubelet sem reiniciar o processo.
      let credential: string;
      try {
        credential = (await readFile(credentialFile, "utf8")).trim();
      } catch {
        throw new RunTokenUnavailableError();
      }
      if (!credential) throw new RunTokenUnavailableError();
      headers.authorization = `Bearer ${credential}`;
    }
    const response = await request(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([closed, AbortSignal.timeout(requestTimeoutMs)]),
    });
    const answer = (await response.json().catch(() => undefined)) as { token?: unknown; expiresIn?: unknown; code?: unknown } | undefined;
    if (response.status === 403 && answer?.code === "user_inactive") throw new RunTokenRefusedError();
    const permanent = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
    if (permanent) throw new RunTokenIssuerError(response.status);
    if (!response.ok || typeof answer?.token !== "string" || !(typeof answer.expiresIn === "number" && answer.expiresIn > 0)) {
      throw new RunTokenUnavailableError();
    }
    return { token: answer.token, expiresIn: answer.expiresIn };
  }

  return {
    lease(body, { signal } = {}) {
      const closed = new AbortController();
      const refused = new AbortController();
      let current: { token: string; useUntil: number } | undefined;
      let failure: Error | undefined;
      let failures = 0;
      let renewing = false;
      let disarm: (() => void) | undefined;
      /** Quem espera em `token()` acorda a cada pedido que termina, e no fechamento. */
      let waiting: (() => void)[] = [];
      const wake = () => {
        const woken = waiting;
        waiting = [];
        for (const resolve of woken) resolve();
      };

      const renew = async (): Promise<void> => {
        if (renewing || failure || closed.signal.aborted) return;
        renewing = true;
        disarm?.();
        // O prazo conta de antes do pedido: a demora da resposta nunca alonga o token.
        const askedAt = now();
        try {
          const issued = await issue(body, closed.signal);
          if (closed.signal.aborted) return;
          const lifetime = issued.expiresIn * 1000;
          current = { token: issued.token, useUntil: askedAt + lifetime - Math.min(30_000, lifetime / 10) };
          failures = 0;
          disarm = setTimer(() => void renew(), (lifetime * 2) / 3);
        } catch (error) {
          if (closed.signal.aborted) return;
          if (error instanceof RunTokenRefusedError || error instanceof RunTokenIssuerError) {
            failure = error;
            current = undefined;
            if (error instanceof RunTokenRefusedError) refused.abort(error);
          } else {
            disarm = setTimer(() => void renew(), Math.min(maxRetryMs, retryMs * 2 ** failures));
            failures += 1;
          }
        } finally {
          renewing = false;
          wake();
        }
      };

      const close = () => {
        if (closed.signal.aborted) return;
        closed.abort();
        disarm?.();
        current = undefined;
        signal?.removeEventListener("abort", close);
        wake();
      };

      if (signal?.aborted) close();
      else signal?.addEventListener("abort", close, { once: true });
      void renew();

      return {
        refused: refused.signal,
        close,
        async token() {
          let expired = false;
          let cancelDeadline: (() => void) | undefined;
          try {
            for (;;) {
              if (closed.signal.aborted) throw new Error("O token desta execucao ja foi encerrado.");
              if (failure) throw failure;
              if (current && now() < current.useUntil) return current.token;
              if (expired) throw new RunTokenUnavailableError();
              // O relogio saltou o prazo (o computador dormiu) antes de o timer disparar: pede ja. Depois de uma falha, quem
              // pede de novo e o timer da nova tentativa.
              if (failures === 0) void renew();
              await new Promise<void>((resolve) => {
                waiting.push(resolve);
                cancelDeadline ??= setTimer(() => {
                  expired = true;
                  wake();
                }, waitMs);
              });
            }
          } finally {
            cancelDeadline?.();
          }
        },
      };
    },
  };
}
