import type { z } from "zod";

/** O que o pacote pede ao modelo: as instrucoes, a frase e o formato da resposta. */
export interface StructuredRequest<S extends z.ZodType> {
  /** As regras e os exemplos, que nao mudam entre as chamadas. */
  system: string;
  /** A entrada do usuario, tratada como dado e nunca como instrucao. */
  prompt: string;
  /** O formato da resposta; tem de descrever um objeto. */
  schema: S;
  /** O nome da ferramenta pela qual o modelo responde, para o modelo e para o log. */
  toolName: string;
}

export interface StructuredResponse<T> {
  /** A resposta, ja conferida com o `schema` do pedido. */
  value: T;
  /** O modelo que respondeu. */
  model: string;
  provider?: string;
}

/**
 * A porta de chamada estruturada ao modelo, injetada por quem chama. E um subconjunto do `completeStructured` de
 * `@repo/agents` (o worker a monta com o modelo escolhido, a execucao e o `signal`): o pacote nao conhece o pi, a
 * chave, o provedor nem o banco. Falhas do modelo sobem como excecao.
 */
export type StructuredCompletion = <S extends z.ZodType>(
  request: StructuredRequest<S>,
) => Promise<StructuredResponse<z.output<S>>>;
