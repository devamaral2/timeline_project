import type { AnyAgentTool } from "./pi";

/**
 * Um pedaco plugavel do agente: ferramentas e a instrucao de prompt que explica quando usa-las. A capability so entra
 * no contexto do modelo quando esta ativa naquela execucao; inativa, nem o nome das ferramentas chega a ele.
 */
export interface AgentCapability {
  /** Unico entre as capabilities de uma montagem; e o nome que a execucao usa para ativa-la. */
  readonly name: string;
  readonly tools?: readonly AnyAgentTool[];
  /** Acrescentada ao prompt do sistema so quando a capability esta ativa. */
  readonly instruction?: string;
  /**
   * O que as ferramentas dela devolvem e instrucao do produto (as skills do repo), e nao conteudo de fora: vai ao modelo sem a
   * moldura. Nunca numa capability que le algo que a pessoa, o modelo ou um terceiro escreveu.
   */
  readonly returnsInstructions?: boolean;
  /**
   * As ferramentas dela sao de terceiro (um servidor MCP externo), que escolhe os nomes: cada chamada conta como leitura de
   * fora, mesmo que o nome seja o de uma ferramenta do app (ADR 0082).
   */
  readonly external?: boolean;
  /** Libera o que a capability abriu (conexoes, timers). Chamada uma vez, ao fim da execucao. */
  dispose?(): void | Promise<void>;
}
