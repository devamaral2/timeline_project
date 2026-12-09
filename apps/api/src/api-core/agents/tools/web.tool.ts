import { z } from "zod";
import type { AgentTool } from "../agent-tool";
import {
  assertPublicHttpUrl, clipMarkdown, FETCH_PAGE_MAX_CHARS, PageRefusedError, WebSearchUnavailableError, type WebSearch,
} from "../web/web-search";

/** Quantos resultados uma busca devolve ao agente. */
export const WEB_SEARCH_MAX_RESULTS = 5;

/** O trecho de cada resultado que volta ao agente: o texto volta para o modelo e tem teto. */
const SNIPPET_MAX_CHARS = 600;

/** Uma falha da busca volta ao agente como resultado de erro, com o motivo; ele decide o que fazer sem a internet. */
function failure(error: unknown): { failed: true; text: string } {
  if (error instanceof WebSearchUnavailableError || error instanceof PageRefusedError) return { failed: true, text: error.message };
  return { failed: true, text: "A busca na internet falhou agora. Responda sem ela, dizendo que o número é uma estimativa." };
}

const searchInput = z.object({ query: z.string().trim().min(1).max(300).describe("O que buscar, em linguagem natural.") });
const fetchInput = z.object({ url: z.string().trim().min(1).max(2000).describe("Endereço http ou https de uma página pública.") });

/**
 * `web_search`: busca na internet e devolve os melhores resultados (titulo, endereco e um trecho). So le; nunca grava
 * nada. Os enderecos que aparecem aqui sao candidatos a fonte; ler a pagina inteira e `fetch_page`.
 */
export function webSearchTool(web: WebSearch): AgentTool<z.infer<typeof searchInput>> {
  return {
    name: "web_search",
    writes: false,
    description: [
      "Busca na internet. Devolve até 5 resultados, cada um com título, endereço (url) e um trecho.",
      "Use para achar calorias, informação nutricional e receitas do que você não conhece de cabeça.",
      "Não grava nada. Para ler uma página inteira, use fetch_page com o endereço do resultado.",
    ].join("\n"),
    input: searchInput,
    async execute({ query }, { signal }) {
      try {
        const found = await web.search({ query, maxResults: WEB_SEARCH_MAX_RESULTS, signal });
        const results = found.slice(0, WEB_SEARCH_MAX_RESULTS).map((result) => ({
          title: result.title, url: result.url, snippet: result.snippet.slice(0, SNIPPET_MAX_CHARS),
        }));
        return { text: JSON.stringify({ results }) };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/**
 * `fetch_page`: le uma pagina publica e devolve o texto dela em markdown, com limite de tamanho. So `http` e `https` de
 * servidores publicos; qualquer outro endereco e recusado antes de sair deste servidor. A pagina lida entra nas fontes
 * da execucao: o servidor as acrescenta a resposta se o agente esquecer de cita-las.
 */
export function fetchPageTool(web: WebSearch): AgentTool<z.infer<typeof fetchInput>> {
  return {
    name: "fetch_page",
    writes: false,
    description: [
      "Lê uma página pública da internet e devolve o texto dela em markdown (cortado se for muito longo).",
      "Só aceita endereços http ou https de servidores públicos. Não grava nada.",
      "Cite na resposta o endereço de toda página de onde tirou um número.",
    ].join("\n"),
    input: fetchInput,
    async execute({ url }, { signal, state }) {
      try {
        const address = assertPublicHttpUrl(url);
        const page = await web.fetchPage({ url: address.href, signal });
        const { markdown, truncated } = clipMarkdown(page.markdown, FETCH_PAGE_MAX_CHARS);
        state.cite(page.url || address.href);
        return { text: JSON.stringify({ url: page.url || address.href, title: page.title ?? null, truncated, markdown }) };
      } catch (error) {
        return failure(error);
      }
    },
  };
}
