import { z } from "zod";
import { WebSearchUnavailableError, type WebPage, type WebSearch, type WebSearchResult } from "../../api-core/agents/web/web-search";

const ENDPOINT = "https://api.tavily.com";
const TIMEOUT_MS = 20_000;

const searchResponse = z.object({
  results: z.array(z.object({ title: z.string().default(""), url: z.string(), content: z.string().default("") })),
});
const extractResponse = z.object({
  results: z.array(z.object({ url: z.string(), raw_content: z.string().default("") })),
  failed_results: z.array(z.object({ url: z.string(), error: z.string().optional() })).default([]),
});

/**
 * A busca na internet pelo Tavily (ADR 0038): uma chamada HTTP com a chave no cabecalho, resultados com titulo, endereco e
 * trecho, e `extract` que devolve a pagina em markdown. A leitura da pagina e feita do lado do Tavily: nada da rede deste
 * servidor e tocado por `fetch_page`. Sem chave, a busca e indisponivel e o agente le o motivo.
 */
export class TavilyWebSearch implements WebSearch {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly request: typeof fetch = fetch,
  ) {}

  async search(input: { query: string; maxResults: number; signal?: AbortSignal }): Promise<WebSearchResult[]> {
    const body = await this.post("/search", { query: input.query, max_results: input.maxResults, search_depth: "basic" }, input.signal);
    return searchResponse.parse(body).results.map((result) => ({ title: result.title, url: result.url, snippet: result.content }));
  }

  async fetchPage(input: { url: string; signal?: AbortSignal }): Promise<WebPage> {
    const body = extractResponse.parse(await this.post("/extract", { urls: [input.url], format: "markdown" }, input.signal));
    const page = body.results[0];
    if (!page) throw new Error(`O provedor de busca não conseguiu ler ${input.url}${body.failed_results[0]?.error ? `: ${body.failed_results[0].error}` : ""}.`);
    return { url: page.url || input.url, markdown: page.raw_content };
  }

  private async post(path: string, payload: unknown, signal?: AbortSignal): Promise<unknown> {
    if (!this.apiKey) throw new WebSearchUnavailableError();
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await this.request(`${ENDPOINT}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error(`O provedor de busca respondeu HTTP ${response.status}.`);
    return response.json();
  }
}
