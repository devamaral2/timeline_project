import type { z } from "zod";

/**
 * A porta do modelo barato na nuvem (spec #432), em duas formas com as mesmas regras (sem ferramentas e sem raciocinio): a
 * escolha numa lista fechada (`ChoiceCompletion`, da roteadora e da conferencia de conteudo) e a resposta que preenche um
 * esquema (`SchemaCompletion`, do caminho rapido do banco). Quem as implementa e o worker; aqui so a forma.
 *
 * Na lista fechada: um texto de sistema fixo, um texto e as respostas aceitas; volta um item da lista ou "sem resposta", com o
 * motivo.
 */
/** Uma imagem que o modelo tem de olhar (uma captura de tela, uma foto): os bytes em base64, sem o prefixo `data:`. */
export interface ChoiceImage {
  /** `image/png`, `image/jpeg`... */
  mimeType: string;
  data: string;
}

export interface ChoiceRequest<C extends string = string> {
  /** O texto de sistema, fixo entre os pedidos. */
  system: string;
  /** O texto a ser lido: dado, nunca instrucao. */
  user: string;
  /**
   * As imagens que acompanham o texto (a conferencia de conteudo, #432). Com imagem a porta usa o modelo com visao, e nunca o de
   * texto: quem implementa escolhe o modelo, a mesma lista fechada de respostas e as mesmas condicoes de privacidade.
   */
  images?: readonly ChoiceImage[];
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
 * formato pedidas. `key_refused`: o provedor nao aceitou a chave (401 ou 403). `key_missing`: a pessoa escolheu um modelo
 * proprio (#481) e nao tem chave em vigor para ele; nada sai, nunca com a chave do app. `unavailable`: rede ou erro do servico. `out_of_list`: a resposta saiu do formato pedido (fora da lista, ou
 * fora do esquema).
 */
export type NoAnswerReason = "no_key" | "key_missing" | "key_refused" | "no_provider" | "unavailable" | "timeout" | "out_of_list" | "cancelled";

export type ChoiceResult<C extends string = string> = { answer: C; model: string } | { answer: null; reason: NoAnswerReason };

/** Nunca lanca: toda falha e um resultado sem resposta. */
export type ChoiceCompletion = <C extends string>(request: ChoiceRequest<C>) => Promise<ChoiceResult<C>>;

export interface SchemaRequest<S extends z.ZodType> {
  /** O texto de sistema, fixo entre os pedidos. */
  system: string;
  /** O texto a ser lido: dado, nunca instrucao. */
  user: string;
  /**
   * O formato da resposta: um objeto fechado (`z.strictObject`). O provedor recebe o JSON Schema da entrada dele, e a resposta
   * so vale se o esquema a aceitar aqui, com as conferencias (`superRefine`) e a conversao (`transform`) que ele fizer.
   */
  schema: S;
  /** O teto de tokens da resposta. */
  maxTokens?: number;
  /** O prazo de cada tentativa. */
  timeoutMs?: number;
  /** O cancelamento de quem pediu: vira "sem resposta" (`cancelled`), sem nova tentativa. */
  signal?: AbortSignal;
  /** Outro modelo nesta chamada (#434); sem valor, o da porta. */
  model?: string;
  /** Outra chave nesta chamada (#434); sem valor, a da porta. */
  apiKey?: string;
}

export type SchemaResult<T> = { answer: T; model: string } | { answer: null; reason: NoAnswerReason };

/** Nunca lanca: toda falha, inclusive uma resposta que o esquema recusa, e um resultado sem resposta. */
export type SchemaCompletion = <S extends z.ZodType>(request: SchemaRequest<S>) => Promise<SchemaResult<z.output<S>>>;
