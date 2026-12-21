/**
 * O `fetch` contado da avaliacao: cada tentativa (tambem a nova que a porta faz) e uma chamada; o custo e a soma de
 * `usage.cost` das respostas recebidas (uma chamada cancelada no meio nao diz o custo dela). Nunca guarda nem registra o
 * pedido, os cabecalhos ou a chave.
 */
export interface Meter {
  fetch: typeof fetch;
  calls: number;
  costUsd: number;
  /** Os modelos que as respostas disseram ter respondido. */
  models: Set<string>;
  /** Preenchido quando o provedor recusa a chave ou a conta: nada do que vier depois mede coisa alguma. */
  fatal?: string;
}

const FATAL: Record<number, string> = {
  401: "o OpenRouter recusou a chave (401): confira a FREE_MODEL_API_KEY",
  402: "a conta do OpenRouter esta sem credito (402)",
  403: "o OpenRouter recusou a chamada (403): confira a chave e as permissoes da conta",
};

export function createMeter(send: typeof fetch = globalThis.fetch): Meter {
  const meter: Meter = {
    calls: 0,
    costUsd: 0,
    models: new Set(),
    fetch: async (input, init) => {
      meter.calls += 1;
      const response = await send(input, init);
      const fatal = FATAL[response.status];
      if (fatal) meter.fatal = fatal;
      const body = (await response
        .clone()
        .json()
        .catch(() => undefined)) as { model?: unknown; usage?: { cost?: unknown } } | undefined;
      if (typeof body?.usage?.cost === "number") meter.costUsd += body.usage.cost;
      if (typeof body?.model === "string") meter.models.add(body.model);
      return response;
    },
  };
  return meter;
}
