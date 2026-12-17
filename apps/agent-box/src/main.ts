import { Box } from "./box/box";
import { statePaths, sweepState } from "./box/state";
import { readConfig } from "./config";
import { createAgentBox } from "./server";

/**
 * O box do coder (ADR 0050): o laco do agente roda no worker, e o box so executa as ferramentas que precisam de isolamento
 * (arquivos e shell), como um servidor MCP por HTTP, e responde `GET /health`. Em desenvolvimento roda no host, com
 * `AGENT_BOX_ALLOW_HOST=1`, ao lado do worker; em producao, no container do box.
 */
async function bootstrap(): Promise<void> {
  const config = readConfig();
  let box: Box | undefined;
  if (config.tools.enabled) {
    box = new Box({ workspaceRoot: config.workspaceRoot, idleMs: config.idleMs, maxRuns: config.maxRuns });
    await box.init();
    const removed = await sweepState(statePaths(config.workspaceRoot), config.journalTtlMs, Date.now());
    if (removed > 0) console.log(`[agent-box] ${removed} pasta(s) antigas do diario e das saidas longas removidas`);
  } else {
    console.warn(`[agent-box] ferramentas desligadas: ${config.tools.reason}`);
  }
  const service = createAgentBox({ host: config.host, port: config.port, box, runTokenSecret: config.runTokenSecret });
  const port = await service.listen();
  console.log(`[agent-box] pronto em ${config.host}:${port}${box ? ` (workspace ${config.workspaceRoot}, boot ${box.bootId})` : " (so /health)"}`);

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
  console.error(`[agent-box] nao subiu: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
