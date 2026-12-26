import type { ExternalOperationInfo } from "@repo/contracts/external-writes";
import type { ExternalWriteTarget } from "@repo/domain";
import type { Verdict } from "./rule";

/**
 * O catalogo de um servico: o que a regra sabe de cada ferramenta dele. Incluir um servico e acrescentar um catalogo em
 * `catalogs.ts`; a regra, o registro e (adiante) o pedido e as telas nao mudam.
 */

export type OperationInfo = ExternalOperationInfo;

/** O que o catalogo tira dos parametros de uma chamada. */
export interface ClassifiedCall {
  operation: string;
  level: Verdict;
  destination: ExternalWriteTarget | undefined;
  allowable: boolean;
  /** A acao e o destino por extenso, montados pelo codigo. */
  summary: string;
}

/** O estado do servico no momento do pedido, como fica gravado. */
export type PinnedState = Readonly<Record<string, string>>;

export interface PinnedCall {
  /** Os parametros que vao na chamada. */
  args: Readonly<Record<string, unknown>>;
  pinned?: PinnedState;
  /** O que o cartao mostra alem dos parametros. */
  fields?: { label: string; value: string }[];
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
   * O pedido com o estado que a aprovacao prende (o commit do pull request, no merge); `reason` quando nao da para pedir (o
   * estado nao se sabe, ou ja nao e o que o agente informou). `reason` vai ao modelo sem conferencia: nunca leva texto que
   * veio do servico. Sem o metodo, os parametros ficam como estao.
   */
  pin?(tool: string, args: Readonly<Record<string, unknown>>): Promise<PinnedCall | { reason: string }>;
  /**
   * Antes de executar o aprovado: por que o que a pessoa viu ja nao e o de agora (ou por que nao da para conferir), numa
   * frase; nada quando segue igual. `pinned` e o que `pin` devolveu.
   */
  changed?(tool: string, args: Readonly<Record<string, unknown>>, pinned: PinnedState | undefined): Promise<string | undefined>;
  /** O nome de um parametro como a pessoa o le no cartao; sem ele, o do proprio parametro. */
  fieldLabel?(param: string): string | undefined;
}

/** A acao por extenso: o rotulo da operacao e o destino ja normalizado. */
export function describeAction(label: string, destination: ExternalWriteTarget | undefined): string {
  if (!destination) return label;
  const where = [destination.branch ? `branch ${destination.branch}` : undefined, destination.number ? `#${destination.number}` : undefined].filter((part) => part !== undefined);
  return `${label} em ${destination.target}${where.length > 0 ? ` (${where.join(", ")})` : ""}`;
}
