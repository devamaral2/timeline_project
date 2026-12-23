import { apiOpenApiDocument } from "../../apps/api/src/server/api-documentation";
import { DECLARED_API_OPERATIONS, openApiPath } from "../../apps/api/src/server/declared-operations";
import { INEXISTENTES, type Ids, type Meus } from "./dados";
import type { Matriz, Pedido } from "./matriz";

/**
 * Os identificadores que cada rota da API aceita fora do caminho, lidos do contrato dela (os esquemas do OpenAPI): um campo novo
 * que nomeia um recurso deixa a matriz vermelha ate um caso pedir, por ele, o que e de outra pessoa.
 */

/** Um campo cujo nome diz que ele leva um id: `projectId`, `subtaskIds`, o `id` de um item, `copyOf`. */
const LEVA_ID = /(^|\.)(id|copyOf)$|Ids?$/;

interface Esquema {
  $ref?: string;
  properties?: Record<string, Esquema>;
  items?: Esquema;
  anyOf?: Esquema[];
  oneOf?: Esquema[];
  allOf?: Esquema[];
}

const documento = apiOpenApiDocument(DECLARED_API_OPERATIONS) as unknown as {
  paths: Record<string, Record<string, { parameters?: Array<{ in: string; name: string }>; requestBody?: { content: Record<string, { schema: Esquema }> } }>>;
  components: { schemas: Record<string, Esquema> };
};

/** Os campos de um esquema que levam um id, pelo caminho deles; um item de lista nao entra no caminho. */
function camposDe(esquema: Esquema, caminho = "", vistos: readonly string[] = []): string[] {
  if (esquema.$ref) {
    const nome = esquema.$ref.split("/").at(-1)!;
    const alvo = documento.components.schemas[nome];
    if (!alvo) throw new Error(`o documento nao tem o esquema ${esquema.$ref}`);
    return vistos.includes(nome) ? [] : camposDe(alvo, caminho, [...vistos, nome]);
  }
  const dentro = [...(esquema.anyOf ?? []), ...(esquema.oneOf ?? []), ...(esquema.allOf ?? []), ...(esquema.items ? [esquema.items] : [])];
  const campos = Object.entries(esquema.properties ?? {}).flatMap(([nome, valor]) => {
    const aqui = caminho ? `${caminho}.${nome}` : nome;
    return [...(LEVA_ID.test(aqui) ? [aqui] : []), ...camposDe(valor, aqui, vistos)];
  });
  return [...campos, ...dentro.flatMap((parte) => camposDe(parte, caminho, vistos))];
}

/** Os campos com id que a rota aceita na consulta (`?campo`) e no corpo. */
export function referenciasDa(rota: string): string[] {
  const [metodo, caminho] = rota.split(" ") as [string, string];
  // As rotas da propria documentacao nao estao no documento.
  const operacao = documento.paths[openApiPath(caminho)]?.[metodo.toLowerCase()];
  const consulta = (operacao?.parameters ?? []).filter(({ in: onde, name }) => onde === "query" && LEVA_ID.test(name)).map(({ name }) => `?${name}`);
  const corpo = Object.values(operacao?.requestBody?.content ?? {}).flatMap(({ schema }) => camposDe(schema));
  return [...new Set([...consulta, ...corpo])];
}

function folhas(valor: unknown, caminho = ""): Array<[string, unknown]> {
  if (Array.isArray(valor)) return valor.flatMap((item) => folhas(item, caminho));
  if (valor === null || typeof valor !== "object") return [[caminho, valor]];
  return Object.entries(valor).flatMap(([nome, dentro]) => folhas(dentro, caminho ? `${caminho}.${nome}` : nome));
}

function partes({ caminho, corpo }: Pedido): Array<[string, unknown]> {
  const consulta = [...new URL(caminho, "http://x").searchParams].map(([nome, valor]): [string, unknown] => [`?${nome}`, valor]);
  return [...consulta, ...folhas(corpo)];
}

/** Os campos que cada rota aceita e nenhum caso dela usa para pedir o que e da dona. */
export function semPedidoPorReferencia(matriz: Matriz, ana: Ids, meus: Meus, livres: Record<string, string>): string[] {
  return Object.entries(matriz).flatMap(([rota, linha]) => {
    const usados = new Set(linha.casos.flatMap((caso) => {
      const inexistente = partes(caso.pede(INEXISTENTES, meus));
      return partes(caso.pede(ana, meus)).filter(([, valor], indice) => valor !== inexistente[indice]?.[1]).map(([campo]) => campo);
    }));
    return referenciasDa(rota)
      .filter((campo) => !usados.has(campo) && !(campo in livres) && !(`${rota} ${campo}` in livres))
      .map((campo) => `${rota}: ${campo} leva um id e nenhum caso pede por ele o que e da dona. Acrescente o caso, ou diga em \`SEM_DONO\` por que ele nao e de ninguem.`);
  });
}
