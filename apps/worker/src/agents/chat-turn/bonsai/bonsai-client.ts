import { type BonsaiCompletion, RoutingUnavailableError } from "@repo/routing";
import { z } from "zod";

/** O prazo de quem nao diz um: o do servidor do Bonsai, em CPU. */
const DEFAULT_TIMEOUT_MS = 20_000;

const response = z.object({ text: z.string(), model: z.string() });

export interface BonsaiClientOptions {
  /** O endereco do servidor do Bonsai (`apps/bonsai`), lido a cada chamada (`BONSAI_URL`); sem ele a porta lanca `no_url`. */
  url?: () => string | undefined;
  /** O token do servidor (`BONSAI_TOKEN`), se ele exigir um. */
  token?: () => string | undefined;
  /** O `fetch`; ausente, o global e lido a cada chamada (o que o ambiente troca depois, como o MSW, vale). */
  fetch?: typeof fetch;
}

/** Ha um servidor do Bonsai neste ambiente (`BONSAI_URL`). Sem ele o caminho rapido do banco nao roda. */
export function bonsaiConfigured(): boolean {
  return Boolean(process.env.BONSAI_URL?.trim());
}

/**
 * A porta `BonsaiCompletion` sobre o servidor de `apps/bonsai`: `POST <BONSAI_URL>/v1/complete` com o texto de sistema, o do
 * usuario e a forma da resposta (`choices` ou `grammar`). O servidor guarda o estado depois do texto de sistema, entao cada
 * pedido so processa o texto do usuario. Qualquer falha vira `RoutingUnavailableError("provider")`.
 */
export function createBonsaiCompletion(options: BonsaiClientOptions = {}): BonsaiCompletion {
  const url = options.url ?? (() => process.env.BONSAI_URL?.trim() || undefined);
  const token = options.token ?? (() => process.env.BONSAI_TOKEN?.trim() || undefined);

  return async (request) => {
    const base = url();
    if (!base) throw new RoutingUnavailableError("no_url");
    const timeout = AbortSignal.timeout(request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    const secret = token();
    try {
      const send = options.fetch ?? globalThis.fetch;
      const reply = await send(`${base.replace(/\/+$/, "")}/v1/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(secret ? { Authorization: `Bearer ${secret}` } : {}) },
        body: JSON.stringify({
          system: request.system,
          user: request.user,
          ...(request.choices ? { choices: request.choices } : {}),
          ...(request.grammar ? { grammar: request.grammar } : {}),
          max_tokens: request.maxTokens ?? 64,
        }),
        signal,
      });
      if (!reply.ok) throw new Error(`Bonsai returned HTTP ${reply.status}`);
      return response.parse(await reply.json());
    } catch (error) {
      if (request.signal?.aborted) throw error;
      throw new RoutingUnavailableError("provider");
    }
  };
}
