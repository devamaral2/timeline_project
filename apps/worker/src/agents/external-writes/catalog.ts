import type { ExternalDestination, Verdict } from "./rule";

/**
 * O catalogo de um servico: o que a regra sabe de cada ferramenta dele. Incluir um servico e acrescentar um catalogo em
 * `catalogs.ts`; a regra, o registro e (adiante) o pedido e as telas nao mudam.
 */

export interface OperationInfo {
  /** O padrao: `free` e a linha que escolher um repositorio libera; `ask` so com "sempre permitir" daquela operacao. */
  level: Verdict;
  /** `false`: permissao nenhuma libera, mesmo com o destino certo. */
  allowable?: false;
  /** A acao em poucas palavras, escrita pelo codigo: nunca o texto do modelo. */
  label: string;
}

/** O que o catalogo tira dos parametros de uma chamada. */
export interface ClassifiedCall {
  operation: string;
  level: Verdict;
  destination: ExternalDestination | undefined;
  allowable: boolean;
  /** A acao e o destino por extenso, montados pelo codigo. */
  summary: string;
}

/**
 * `write`: a regra decide cada chamada. `never`: a ferramenta nao chega ao modelo. `read`: leitura que o servidor anota como
 * escrita (cria um trabalho do lado dele) e segue como leitura. `undefined`: fora do catalogo, e vale o que o servidor anota.
 */
export type ToolKind = "read" | "write" | "never";

export interface ServiceCatalog {
  kindOf(tool: string): ToolKind | undefined;
  /** So para `write`. `args` sao os parametros que vao na chamada. */
  classify(tool: string, args: Readonly<Record<string, unknown>>): Promise<ClassifiedCall>;
  /**
   * Os parametros de um pedido, com o estado que a aprovacao prende (o commit do pull request, no merge); `reason` quando nao
   * da para pedir (o estado nao se sabe, ou ja nao e o que o agente informou). Sem o metodo, os parametros ficam como estao.
   */
  pin?(tool: string, args: Readonly<Record<string, unknown>>): Promise<{ args: Readonly<Record<string, unknown>> } | { reason: string }>;
  /** Antes de executar o aprovado: por que o estado preso ja nao e o de agora, numa frase; nada quando segue igual. */
  changed?(tool: string, args: Readonly<Record<string, unknown>>): Promise<string | undefined>;
  /** O nome de um parametro como a pessoa o le no cartao; sem ele, o do proprio parametro. */
  fieldLabel?(param: string): string | undefined;
}

/** A acao por extenso: o rotulo da operacao e o destino ja normalizado. */
export function describeAction(label: string, destination: ExternalDestination | undefined): string {
  if (!destination) return label;
  const where = [destination.branch ? `branch ${destination.branch}` : undefined, destination.number ? `#${destination.number}` : undefined].filter((part) => part !== undefined);
  return `${label} em ${destination.target}${where.length > 0 ? ` (${where.join(", ")})` : ""}`;
}
