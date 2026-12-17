import { readConfig } from "./config";
import { createAgentService } from "./server";

/**
 * O servico do agente (ADR 0050): roda o laco do agente (modelo e ferramentas) para o worker, sem guardar estado. Em
 * desenvolvimento roda no host, ao lado do worker; em producao, no container do box.
 */
async function bootstrap(): Promise<void> {
  const config = readConfig();
  const service = createAgentService({
    token: config.token,
    host: config.host,
    port: config.port,
    appMcpUrl: config.appMcpUrl,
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
