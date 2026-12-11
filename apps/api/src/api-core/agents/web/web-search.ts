import { isIP } from "node:net";

/**
 * A porta da busca na internet (spec #321, ADR 0038): `web_search` e `fetch_page` dos agentes pi falam so com ela. O
 * provedor (hoje o Tavily) fica atras da porta; os testes usam uma busca falsa com paginas de fixture.
 */

export interface WebSearchResult {
  title: string;
  url: string;
  /** O trecho da pagina que casa com a busca. */
  snippet: string;
}

export interface WebPage {
  url: string;
  title?: string;
  /** O texto da pagina em markdown, sem corte: quem usa aplica o limite (`clipMarkdown`). */
  markdown: string;
}

export interface WebSearch {
  search(input: { query: string; maxResults: number; signal?: AbortSignal }): Promise<WebSearchResult[]>;
  /** Le uma pagina publica. O endereco ja foi validado por `assertPublicHttpUrl`. */
  fetchPage(input: { url: string; signal?: AbortSignal }): Promise<WebPage>;
}

/** Sem provedor de busca neste ambiente (falta a chave): o agente le o motivo e segue sem a internet. */
export class WebSearchUnavailableError extends Error {
  constructor(message = "A busca na internet não está ligada neste ambiente.") {
    super(message);
    this.name = "WebSearchUnavailableError";
  }
}

/** O endereco pedido nao pode ser lido: o motivo e para o agente. */
export class PageRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PageRefusedError";
  }
}

/** O teto de texto de uma pagina que volta ao agente, em caracteres. */
export const FETCH_PAGE_MAX_CHARS = 12000;

/** Corta o markdown no limite e avisa o agente de que houve corte. */
export function clipMarkdown(markdown: string, maxChars: number): { markdown: string; truncated: boolean } {
  if (markdown.length <= maxChars) return { markdown, truncated: false };
  return { markdown: `${markdown.slice(0, maxChars)}\n\n… (cortado: a página tem mais texto)`, truncated: true };
}

const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".intranet", ".test"];

/** Um endereco IPv4 que nao e da internet publica: loopback, rede privada, link-local (metadados da nuvem), CGNAT, reservados. */
function privateV4(parts: readonly number[]): boolean {
  const [a = 0, b = 0] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0)
    || (a === 198 && (b === 18 || b === 19));
}

/** `hostname` de um IPv6 sem colchetes, ja normalizado pela URL (`::ffff:7f00:1`). */
function privateV6(host: string): boolean {
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped) {
    const high = Number.parseInt(mapped[1] as string, 16);
    const low = Number.parseInt(mapped[2] as string, 16);
    return privateV4([high >> 8, high & 255, low >> 8, low & 255]);
  }
  if (host === "::" || host === "::1") return true;
  const first = Number.parseInt(host.split(":")[0] || "0", 16);
  // fc00::/7 (local unico), fe80::/10 (link-local), ff00::/8 (multicast) e o 64:ff9b:: (traducao de IPv4).
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00 || host.startsWith("64:ff9b:");
}

/**
 * Valida o endereco que `fetch_page` recebe: so `http` e `https`, sem credenciais no endereco e so de um servidor
 * publico (nada de `localhost`, redes privadas, link-local, nomes sem ponto nem sufixos internos). A URL ja normaliza as
 * formas estranhas de IPv4 (`127.1`, `0x7f.0.0.1`, um numero so), entao a conferencia roda sobre o nome normalizado. A
 * leitura em si e do provedor, que busca do lado dele: nada da rede deste servidor e tocado.
 */
export function assertPublicHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new PageRefusedError("Endereço inválido: passe uma URL completa, começando por http:// ou https://.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PageRefusedError("Recusado: só http e https podem ser lidos.");
  }
  if (url.username || url.password) throw new PageRefusedError("Recusado: o endereço traz credenciais.");

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  const version = isIP(bare);
  const publicHost = version === 4
    ? !privateV4(bare.split(".").map(Number))
    : version === 6
      ? !privateV6(bare)
      : host.includes(".") && !PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix)) && host !== "localhost";
  if (!publicHost) throw new PageRefusedError("Recusado: só leio páginas de servidores públicos da internet.");
  return url;
}
