import { readConfig } from "./config";
import { createAgentService } from "./server";
import { createWorkspacePaths } from "./workspace/paths";

/**
 * O servico do box (ADR 0050): o laco do agente roda no worker, e o box so oferecera as ferramentas do coder (arquivos e shell) nos
 * tickets seguintes. Por enquanto sobe, confere o workspace e responde `GET /health`. Em desenvolvimento roda no host, ao lado do
 * worker; em producao, no container do box.
 */
async function bootstrap(): Promise<void> {
  const config = readConfig();
  // Dentro do box a raiz do workspace tem de existir: o servico nao sobe a meio caminho de uma execucao do coder.
  if (config.sandbox === "container") await createWorkspacePaths(config.workspace);
  const service = createAgentService({ host: config.host, port: config.port });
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
