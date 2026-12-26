import { MCP_BODY_LIMIT_BYTES } from "@repo/contracts/access-key";
import { BadRequestError } from "../common/http-errors";

/**
 * O teto de cada texto e de cada lista que chega a API, pelo corpo ou pela query. Vale em toda rota, porque quem confere e
 * o registrador; o esquema ou o dominio de cada campo pode ser mais estreito. Os valores sao folgados: so barram o que nenhum
 * cliente manda.
 */
export const MAX_TEXT_CHARS = 20_000;
export const MAX_LIST_ITEMS = 1_000;
const MAX_QUERY_CHARS = 2_048;
/** Nenhum corpo do app passa de meia duzia de niveis. */
const MAX_DEPTH = 32;

/** Os tetos por nome de campo, em qualquer nivel; o item de uma lista vale como o campo da lista. */
export interface InputLimits {
  readonly text?: Readonly<Record<string, number>>;
  readonly list?: Readonly<Record<string, number>>;
}

/** Os campos mais estreitos que o geral, iguais em toda rota. */
const FIELD_LIMITS = { text: { name: 1_000, title: 1_000, tags: 200 }, list: { tags: 200 } } satisfies InputLimits;

/** O texto longo que o agente e a pessoa escrevem numa descricao ou numa nota (`BODY_MAX` das tools do agente). */
export const LONG_TEXT_CHARS = 100_000;
/** O texto de um alimento (o que a pessoa comeu): uma refeicao cabe de sobra em 4.000, e o calculo nao recebe texto gigante. */
export const FOOD_TEXT_CHARS = 4_000;
/** O texto de um artefato: quem o limita e o corpo da rota, do tamanho do `/mcp`, que aceita um texto quase daquele tamanho. */
export const DOCUMENT_CHARS = MCP_BODY_LIMIT_BYTES;

function walk(value: unknown, field: string, depth: number, limits: InputLimits): void {
  if (typeof value === "string") {
    const max = limits.text?.[field] ?? (FIELD_LIMITS.text as Record<string, number>)[field] ?? MAX_TEXT_CHARS;
    if (value.length > max) throw new BadRequestError(`O campo "${field}" passou do máximo de ${max} caracteres.`);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  if (depth >= MAX_DEPTH) throw new BadRequestError("O corpo tem níveis demais.");
  if (Array.isArray(value)) {
    const max = limits.list?.[field] ?? (FIELD_LIMITS.list as Record<string, number>)[field] ?? MAX_LIST_ITEMS;
    if (value.length > max) throw new BadRequestError(`O campo "${field}" passou do máximo de ${max} itens.`);
    for (const item of value) walk(item, field, depth + 1, limits);
    return;
  }
  for (const [key, item] of Object.entries(value)) walk(item, key, depth + 1, limits);
}

/** Recusa (400) o pedido com um texto ou uma lista acima do teto; `limits` sao os tetos proprios da rota para o corpo. */
export function assertWithinLimits(request: { body: unknown; query: unknown }, limits: InputLimits = {}): void {
  walk(request.body, "body", 0, limits);
  for (const [key, value] of Object.entries((request.query ?? {}) as Record<string, unknown>)) {
    walk(value, key, 0, { text: { [key]: MAX_QUERY_CHARS } });
  }
}
