import type { z } from "zod";

/**
 * O que a roteadora pede ao modelo: uma chamada com a resposta presa a um schema. O worker a liga a
 * `completeStructured` de `@repo/agents` (modelo, chave e orcamento de tempo ficam la); este pacote so conhece a forma.
 */
export interface StructuredRequest<S extends z.ZodType> {
  system: string;
  /** A mensagem unica do usuario para o modelo. */
  prompt: string;
  /** O schema da resposta; tem de descrever um objeto. */
  schema: S;
  /**
   * As perguntas de sim ou nao que a chamada faz, pelo nome (`ROUTING_CONFIG.questions`). Uma porta que consulta um servico de
   * perguntas (o JEV) manda so estas; sem o campo, as tres perguntas de destino.
   */
  questions?: readonly string[];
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

/** A roteadora nao pode responder: o worker lanca isto da porta quando sabe o motivo. Qualquer outro erro vira `jev_error`. */
export class RoutingUnavailableError extends Error {
  constructor(readonly reason: "no_api_key" | "provider") {
    super("Roteadora indisponivel");
    this.name = "RoutingUnavailableError";
  }
}
