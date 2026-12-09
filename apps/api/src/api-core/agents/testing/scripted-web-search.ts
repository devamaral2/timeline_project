import { WebSearchUnavailableError, type WebPage, type WebSearch, type WebSearchResult } from "../web/web-search";

/**
 * A busca falsa dos testes (spec #321): guarda o que o agente buscou e leu, devolve os resultados e as paginas de fixture
 * combinados e nunca sai da maquina. `unavailable` imita um ambiente sem chave de busca.
 */
export class ScriptedWebSearch implements WebSearch {
  readonly searches: string[] = [];
  readonly fetched: string[] = [];
  results: WebSearchResult[] = [];
  readonly pages = new Map<string, WebPage>();
  unavailable = false;

  async search(input: { query: string; maxResults: number }): Promise<WebSearchResult[]> {
    this.searches.push(input.query);
    if (this.unavailable) throw new WebSearchUnavailableError();
    return this.results.slice(0, input.maxResults);
  }

  async fetchPage(input: { url: string }): Promise<WebPage> {
    this.fetched.push(input.url);
    if (this.unavailable) throw new WebSearchUnavailableError();
    const page = this.pages.get(input.url);
    if (!page) throw new Error(`pagina fora da fixture: ${input.url}`);
    return page;
  }

  reset(): void {
    this.searches.length = 0;
    this.fetched.length = 0;
    this.results = [];
    this.pages.clear();
    this.unavailable = false;
  }
}
