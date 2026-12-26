import type { ServiceCatalog } from "./catalog";
import { createGithubCatalog, GITHUB_OPERATIONS } from "./github-catalog";
import { createGithubFacts } from "./github-facts";

/** As leituras do Firecrawl que o servidor anota como escrita porque abrem um trabalho do lado dele. */
const FIRECRAWL_READS: ReadonlySet<string> = new Set(["firecrawl_crawl", "firecrawl_scrape"]);

const firecrawlCatalog: ServiceCatalog = {
  kindOf: (tool) => (FIRECRAWL_READS.has(tool) ? "read" : undefined),
  classify: () => Promise.reject(new Error("The Firecrawl catalog has no writes")),
};

/**
 * Se escolher o repositorio em Configuracoes libera esta operacao nele: so a linha "Livre" do catalogo do servico. Servico sem
 * catalogo, ou operacao fora dele, nao.
 */
export function coveredByChoice(service: string, operation: string): boolean {
  if (service !== "github" || !Object.hasOwn(GITHUB_OPERATIONS, operation)) return false;
  return GITHUB_OPERATIONS[operation as keyof typeof GITHUB_OPERATIONS].level === "free";
}

export interface CatalogContext {
  /** Sem ele, o que depende de consultar o GitHub pergunta: e assim que nenhum teste chega ao GitHub de verdade. */
  githubApiUrl?: string;
  /** A chave da pessoa neste servico. */
  token?: string;
  refused(): Promise<Error | undefined>;
  signal?: AbortSignal;
}

/** O catalogo do servico, pelo nome da chave no vault. Sem catalogo, toda escrita dele pergunta. */
export function catalogOf(service: string, { githubApiUrl, token, refused, signal }: CatalogContext): ServiceCatalog | undefined {
  if (service === "firecrawl") return firecrawlCatalog;
  if (service !== "github") return undefined;
  return createGithubCatalog(githubApiUrl && token ? createGithubFacts({ apiUrl: githubApiUrl, token, refused, signal }) : undefined);
}
