/**
 * A parada por prompt injection (spec #432, #449): um conteudo de fora tentava dar ordens ao agente. O worker escreve o texto e o
 * guarda no erro da execucao, depois do codigo; a API o poe no `message` do pedido e web, Android e desktop o mostram como veio.
 */

export const PROMPT_INJECTION_CODE = "prompt_injection";

/**
 * De onde veio o conteudo. `terminal`: o que o box devolve do computador da pessoa (o `bash` e os arquivos). `app`: o que ja estava
 * guardado no app (paginas salvas pela extensao, transcricoes, notas e artefatos) e o agente le por uma ferramenta ou por um pedido
 * de edicao: pode ter vindo de terceiros antes de ser guardado.
 */
export const CONTENT_SOURCES = ["web", "mcp", "browser", "gmail", "terminal", "app"] as const;

export type ContentSource = (typeof CONTENT_SOURCES)[number];

const SOURCE_LABELS: Record<ContentSource, string> = {
  web: "da web",
  mcp: "de um servidor MCP externo",
  browser: "do navegador do computador",
  gmail: "do Gmail",
  terminal: "do terminal ou dos arquivos do computador",
  app: "de um conteúdo guardado no app",
};

/** O que se registra de um conteudo barrado ou retido: nunca o conteudo. O `address` ja vem mascarado. */
export interface ContentOrigin {
  source: ContentSource;
  tool: string;
  address?: string;
}

/** O endereco fecha o texto, sem ponto depois: quem o copia nao leva a pontuacao junto. */
export function promptInjectionText({ source, tool, address }: ContentOrigin): string {
  const text = `Parei a execução: um conteúdo externo tentava dar ordens ao agente. Ele veio ${SOURCE_LABELS[source]} (ferramenta ${tool}) e não foi entregue ao agente.`;
  return address ? `${text} Endereço: ${address}` : text;
}

const PREFIX = `${PROMPT_INJECTION_CODE}: `;

/** O erro que a execucao guarda. */
export const promptInjectionMessage = (origin: ContentOrigin): string => `${PREFIX}${promptInjectionText(origin)}`;

/** O texto de uma execucao que parou por isto, pelo erro que ela guarda; `undefined` para qualquer outro erro. */
export function promptInjectionRunText(error: string | null | undefined): string | undefined {
  return error?.startsWith(PREFIX) ? error.slice(PREFIX.length) : undefined;
}
