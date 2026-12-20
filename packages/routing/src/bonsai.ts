/**
 * A porta do Bonsai (o servidor de `apps/bonsai`): um texto de sistema fixo, o texto do usuario e a resposta presa por
 * `choices` (uma das opcoes, exata) ou por uma gramatica GBNF. O worker a liga ao HTTP; este pacote so conhece a forma.
 */
export interface BonsaiRequest {
  /** Igual entre pedidos do mesmo tipo: o servidor guarda o estado depois dele. */
  system: string;
  user: string;
  choices?: readonly string[];
  grammar?: string;
  maxTokens?: number;
  /** O orcamento da chamada; estourou, a porta lanca. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface BonsaiResponse {
  text: string;
  /** O modelo que respondeu, para o registro (`bonsai/Ternary-Bonsai-2-9B-Q2_0`). */
  model: string;
}

/** Lanca quando o Bonsai nao responde; `RoutingUnavailableError` diz o motivo conhecido. */
export type BonsaiCompletion = (request: BonsaiRequest) => Promise<BonsaiResponse>;
