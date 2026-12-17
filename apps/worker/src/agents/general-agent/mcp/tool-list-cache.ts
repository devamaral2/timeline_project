import type { McpTool } from "./pi-mcp";

/** Quanto a lista de tools de um servidor vale: o prompt nao muda entre execucoes e o cache de prompt dos provedores vale. */
export const TOOL_LIST_TTL_MS = 10 * 60_000;

/**
 * A lista de tools de cada servidor MCP, em memoria, por `ttlMs` (10 min). A chave inclui o servidor resolvido (URL, cabecalhos,
 * comando), entao outro endereco ou outra credencial nunca recebe a lista de um servidor que nao e o dele. Uma por servico
 * (nao do modulo), para os testes nao se contaminarem.
 */
export class ToolListCache {
  private readonly entries = new Map<string, { tools: McpTool[]; storedAt: number }>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = TOOL_LIST_TTL_MS,
  ) {}

  get(key: string): McpTool[] | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() - entry.storedAt >= this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.tools;
  }

  set(key: string, tools: McpTool[]): void {
    this.entries.set(key, { tools, storedAt: this.now() });
  }
}
