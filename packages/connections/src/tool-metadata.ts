export const COMPOSIO_MCP_DOC_URL = "https://docs.composio.dev/docs/mcp";

export interface ComposioToolkitDocLinks {
  composioMcpUrl: string;
  composioToolkitUrl: string;
  serviceAppUrl: string | null;
}

function sanitizeHttpUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Monta os links oficiais de documentacao no Composio (MCP e pagina do toolkit) e sanitiza
 * o endereco opcional do servico externo para aceitar apenas URLs `http:` ou `https:`.
 */
export function toolkitDocLinksOf(slug: string, appUrl?: string | null): ComposioToolkitDocLinks {
  return {
    composioMcpUrl: COMPOSIO_MCP_DOC_URL,
    composioToolkitUrl: `https://docs.composio.dev/toolkits/${encodeURIComponent(slug.trim().toLowerCase())}`,
    serviceAppUrl: sanitizeHttpUrl(appUrl),
  };
}
