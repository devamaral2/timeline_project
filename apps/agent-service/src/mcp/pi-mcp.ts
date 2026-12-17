/**
 * O `@earendil-works/pi-mcp` so existe em ESM e o servico e CommonJS (a mesma situacao do pi em `packages/agents/src/pi.ts`):
 * os tipos vem de `import()` com `resolution-mode: "import"` e o codigo, de um `import()` dinamico feito uma vez, so quando
 * uma execucao pede os servidores MCP.
 */
export type PiMcp = typeof import("@earendil-works/pi-mcp", { with: { "resolution-mode": "import" } });
export type McpClient = InstanceType<PiMcp["McpClient"]>;
export type McpServerConfig = import("@earendil-works/pi-mcp", { with: { "resolution-mode": "import" } }).McpServerConfig;
export type McpTool = Awaited<ReturnType<McpClient["listTools"]>>[number];

let loading: Promise<PiMcp> | undefined;

export function loadPiMcp(): Promise<PiMcp> {
  loading ??= import("@earendil-works/pi-mcp").catch((error: unknown) => {
    // Uma falha de carga nao deve ficar guardada para sempre.
    loading = undefined;
    throw error;
  });
  return loading;
}
