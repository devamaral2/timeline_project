import { MCP_PATH } from "@repo/contracts/access-key";

/**
 * O endereco publico do MCP desta instalacao, lido no servidor a cada pedido (nunca congelado no build). Em producao vem
 * do manifesto (`https://api.<dominio>/mcp`); em desenvolvimento e o do auth da worktree. Sem ele em producao, `null`: a
 * tela nao inventa um endereco.
 */
export function mcpPublicUrl(env: Record<string, string | undefined> = process.env): string | null {
  if (env.MCP_PUBLIC_URL) return env.MCP_PUBLIC_URL;
  if (env.NODE_ENV === "production") return null;
  return `http://localhost:${env.AUTH_PORT || "3002"}${MCP_PATH}`;
}

/** O gateway (o auth) visto de fora: a mesma origem que serve o MCP. E com ele que o programa dos modelos locais fala (ADR 0098). */
export function gatewayPublicUrl(env: Record<string, string | undefined> = process.env): string | null {
  const url = mcpPublicUrl(env);
  return url && new URL(url).origin;
}
