import type { StoppedRun } from "@repo/agents";
import { workerAuthorization } from "../auth-internal/worker-authorization";

/**
 * O aviso ao auth, pela porta interna, de que uma execucao parou (ADR 0087): o token por execucao dela deixa de ser aceito no
 * gateway e no MCP. O auth nao le o `agents.db`, entao so sabe por aqui (e pela resposta da API a um cancelamento). Um aviso que
 * nao chega nao muda a execucao: o token vence sozinho (ADR 0061).
 */
const RUN_TOKEN_REVOKE_PATH = "/internal/run-tokens/revoke";

export interface RunStopNoticeOptions {
  /** A porta interna do auth (`AUTH_INTERNAL_URL`). */
  url: string;
  /** O arquivo da credencial de conta de servico do worker (`AUTH_CREDENTIAL_FILE`, ADR 0069), lido a cada pedido. */
  credentialFile?: string;
  fetch?: typeof fetch;
  attempts?: number;
  /** A espera antes da primeira nova tentativa (dobra a cada falha). */
  retryMs?: number;
  requestTimeoutMs?: number;
  /** O aviso para o terminal; nunca leva a pessoa nem a credencial. */
  warn: (message: string) => void;
}

/** Poucas tentativas e curtas: o desligamento do worker espera por elas. */
export function createRunStopNotice(options: RunStopNoticeOptions): (run: StoppedRun) => Promise<void> {
  const { fetch: request = fetch, attempts = 3, retryMs = 250, requestTimeoutMs = 3_000, credentialFile, warn } = options;
  const endpoint = `${options.url.replace(/\/+$/, "")}${RUN_TOKEN_REVOKE_PATH}`;

  /** `undefined` quando chegou; senao o motivo, e se vale tentar de novo. */
  async function send(run: StoppedRun): Promise<{ reason: string; transient: boolean } | undefined> {
    try {
      const response = await request(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", ...(await workerAuthorization(credentialFile)) },
        body: JSON.stringify({ userId: run.userId, runId: run.runId, resumable: run.resumable }),
        redirect: "error",
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      await response.body?.cancel();
      if (response.ok) return undefined;
      const transient = response.status >= 500 || response.status === 408 || response.status === 429;
      return { reason: `o auth respondeu ${response.status}`, transient };
    } catch {
      return { reason: "o auth não respondeu", transient: true };
    }
  }

  return async (run) => {
    for (let attempt = 1; ; attempt += 1) {
      const failure = await send(run);
      if (!failure) return;
      if (!failure.transient || attempt >= attempts) {
        warn(`Não consegui avisar o auth de que a execução ${run.runId} parou (${failure.reason}): o token dela vence sozinho em até 10 minutos.`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, retryMs * 2 ** (attempt - 1)));
    }
  };
}
