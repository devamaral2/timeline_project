/**
 * A porta da escolha numa lista fechada (spec #432): um texto de sistema fixo, um texto e as respostas aceitas; volta um item da
 * lista ou "sem resposta", com o motivo. Sem ferramentas e sem raciocinio. A conferencia de conteudo do worker a usa; a
 * roteadora (ticket 5/8) e o caminho rapido do banco (6/8) usam a mesma. Quem a implementa e o worker; aqui so a forma.
 */
export interface ChoiceRequest<C extends string = string> {
  /** O texto de sistema, fixo entre os pedidos. */
  system: string;
  /** O texto a ser lido: dado, nunca instrucao. */
  user: string;
  choices: readonly C[];
  /** O prazo de cada tentativa. */
  timeoutMs?: number;
  /** O cancelamento de quem pediu: vira "sem resposta" (`cancelled`), sem nova tentativa. */
  signal?: AbortSignal;
  /** Outro modelo nesta chamada (a escolha da pessoa, #434); sem valor, o da porta. */
  model?: string;
  /** Outra chave nesta chamada (#434); sem valor, a da porta. */
  apiKey?: string;
}

/**
 * Por que nao houve resposta, sem nome de fornecedor nem de modelo. `no_provider`: ninguem atende as condicoes de privacidade e de
 * formato pedidas. `unavailable`: rede ou erro do servico.
 */
export type NoAnswerReason = "no_key" | "no_provider" | "unavailable" | "timeout" | "out_of_list" | "cancelled";

export type ChoiceResult<C extends string = string> = { answer: C; model: string } | { answer: null; reason: NoAnswerReason };

/** Nunca lanca: toda falha e um resultado sem resposta. */
export type ChoiceCompletion = <C extends string>(request: ChoiceRequest<C>) => Promise<ChoiceResult<C>>;
