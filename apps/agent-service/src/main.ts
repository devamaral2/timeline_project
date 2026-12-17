import { resolve } from "node:path";
import { readConfig } from "./config";
import { readMcpConfigFile } from "./mcp/config";
import { loadPiMcp } from "./mcp/pi-mcp";
import { ToolListCache } from "./mcp/tool-list-cache";
import { createAgentService } from "./server";
import { createWorkspacePaths } from "./workspace/paths";

/** `config/mcp.json` fica ao lado de `src` e de `dist`: o mesmo caminho serve ao `tsx` e ao servico compilado. */
const MCP_CONFIG_FILE = resolve(__dirname, "../config/mcp.json");

/**
 * O servico do agente (ADR 0050): roda o laco do agente (modelo e ferramentas) para o worker, sem guardar estado. Em
 * desenvolvimento roda no host, ao lado do worker; em producao, no container do box.
 */
async function bootstrap(): Promise<void> {
  const config = readConfig();
  // Dentro do box a raiz do workspace tem de existir: o servico nao sobe a meio caminho de uma execucao do coder.
  if (config.sandbox === "container") await createWorkspacePaths(config.workspace);
  const { validateMcpServerConfig } = await loadPiMcp();
  const mcp = { specs: readMcpConfigFile(MCP_CONFIG_FILE, validateMcpServerConfig), env: process.env, cache: new ToolListCache() };
  const service = createAgentService({
    token: config.token,
    host: config.host,
    port: config.port,
    appMcpUrl: config.appMcpUrl,
    mcp,
    // O coder so tem arquivos e shell no box (TDD item 8); fora dele roda como researcher.
    roleEnvironment: { workspace: config.sandbox === "container" },
    ...(config.sandbox === "container" ? { workspace: config.workspace } : {}),
    log: (message, error) => console.error(`[agent-service] ${message}`, error ?? ""),
  });
  const port = await service.listen();
  console.log(`[agent-service] pronto em ${config.host}:${port}`);

  let closing = false;
  const shutdown = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    await service.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

bootstrap().catch((error: unknown) => {
  console.error(`[agent-service] nao subiu: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
