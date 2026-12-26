/**
 * A ferramenta do workspace: o minimo que o servidor MCP do box (`src/server.ts`) precisa para listar e executar. Nao e o `AgentTool` do
 * pi: o box nao carrega o pi nem `@repo/agents` (ADR 0050, `test/arquitetura`); as tools nasceram do pi-coding-agent e guardam o
 * mesmo formato (`execute` devolve `content`, e uma falha lanca um erro).
 */
export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export interface ToolResult {
  content: ToolContent[];
  details?: unknown;
}

export interface BoxTool {
  name: string;
  label?: string;
  description: string;
  /** JSON Schema dos argumentos, como o `tools/list` do MCP o publica. */
  parameters: Record<string, unknown>;
  /** Ferramenta da tela do computador (ADR 0065): so roda com a posse da tela. */
  screen?: boolean;
  /** Uma falha lanca um erro; o servidor a devolve como resultado com `isError`. */
  execute(toolCallId: string, params: unknown, signal?: AbortSignal): Promise<ToolResult>;
}
