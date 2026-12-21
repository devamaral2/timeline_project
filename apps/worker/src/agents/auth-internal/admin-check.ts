import { workerAuthorization } from "./worker-authorization";

/**
 * A pergunta que o worker faz ao auth, pela porta interna (ADR 0061, ADR 0069), antes de usar a chave do app fora do modelo gratis
 * (#492): "esta pessoa e administradora agora?". O papel vem so do auth, e a duvida e "nao": sem caminho interno, com o auth fora
 * do ar, recusando o worker ou respondendo estranho, a pessoa e tratada como comum e o log diz por que. Nada fica guardado: perder
 * o papel vale na pergunta seguinte.
 */
const ADMIN_CHECK_PATH = "/internal/admin";

export type IsAdmin = (userId: string) => Promise<boolean>;

export interface AdminCheckOptions {
  /** A porta interna do auth (`AUTH_INTERNAL_URL`); sem ela nao ha como perguntar. */
  url: string | undefined;
  /** O arquivo da credencial de conta de servico do worker (`AUTH_CREDENTIAL_FILE`, ADR 0069), lido a cada pergunta. */
  credentialFile?: string;
  fetch?: typeof fetch;
  /** Quanto esperar o auth antes de desistir daquela pergunta. */
  timeoutMs?: number;
  /** O aviso para o terminal; nunca leva o id da pessoa, a credencial nem o corpo da resposta. */
  warn: (message: string) => void;
}

export function createAdminCheck(options: AdminCheckOptions): IsAdmin {
  const { fetch: request = fetch, timeoutMs = 5_000, credentialFile, warn } = options;
  const endpoint = options.url ? `${options.url.replace(/\/+$/, "")}${ADMIN_CHECK_PATH}` : undefined;
  let announcedMissing = false;

  const common = (reason: string): false => {
    warn(`Não consegui perguntar ao auth se a pessoa é administradora (${reason}): tratada como pessoa comum.`);
    return false;
  };

  return async (userId) => {
    if (!endpoint) {
      if (!announcedMissing) {
        announcedMissing = true;
        warn("Sem AUTH_INTERNAL_URL o worker não pergunta ao auth quem é administrador: o disparo agendado e o modelo do app fora do grátis seguem a regra comum.");
      }
      return false;
    }
    try {
      const response = await request(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", ...(await workerAuthorization(credentialFile)) },
        body: JSON.stringify({ userId }),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return common(`o auth respondeu ${response.status}`);
      const answer = (await response.json()) as { admin?: unknown } | null;
      if (typeof answer?.admin !== "boolean") return common("resposta fora do formato");
      return answer.admin;
    } catch (error) {
      return common(error instanceof Error && error.name === "TimeoutError" ? "o auth não respondeu a tempo" : "o auth não respondeu");
    }
  };
}
