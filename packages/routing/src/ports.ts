import type { z } from "zod";

/**
 * Uma chamada com a resposta presa a um schema (a mesma forma da porta de `@repo/voice`). O worker a liga a
 * `completeStructured` de `@repo/agents`; o titulo da conversa e os testes do agente a usam. A roteadora usa o Bonsai.
 */
export interface StructuredRequest<S extends z.ZodType> {
  system: string;
  /** A mensagem unica do usuario para o modelo. */
  prompt: string;
  /** O schema da resposta; tem de descrever um objeto. */
  schema: S;
  toolName?: string;
  toolDescription?: string;
  /** O orcamento da chamada inteira; estourou, a porta lanca. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface StructuredResponse<T> {
  /** Ja validado pelo schema do pedido. */
  value: T;
  /** O modelo que respondeu (`provedor/modelo`), para o registro da decisao. */
  model: string;
}

/** A porta da chamada estruturada. Lanca quando o modelo nao responde; `RoutingUnavailableError` diz o motivo conhecido. */
export type StructuredCompletion = <S extends z.ZodType>(
  request: StructuredRequest<S>,
) => Promise<StructuredResponse<z.output<S>>>;

/** O relogio: milissegundos desde a epoca. Mede a latencia e dá a hora que a roteadora ve no pedido. */
export type Clock = () => number;

/** A roteadora nao pode responder: o worker lanca isto da porta quando sabe o motivo (sem `BONSAI_URL`, servidor fora do ar). Qualquer outro erro vira `bonsai_error`. */
export class RoutingUnavailableError extends Error {
  constructor(readonly reason: "no_url" | "provider") {
    super("Roteadora indisponivel");
    this.name = "RoutingUnavailableError";
  }
}
