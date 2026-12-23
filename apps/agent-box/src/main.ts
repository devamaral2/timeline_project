import { createAuthPublicKeys, jwksFetcher } from "@repo/runtime/auth-run-token";
import { startFilterProxy } from "@repo/runtime/filter-proxy";
import { Box } from "./box/box";
import { statePathsAt, sweepState } from "./box/state";
import { readConfig } from "./config";
import { ComputerScreen } from "./screen/computer";
import { createAgentBox } from "./server";

/**
 * O box do coder (ADR 0050, ADR 0057): o laco do agente roda no worker, e o box so executa as ferramentas que precisam de isolamento
 * (arquivos, shell e navegador), como um servidor MCP por HTTP, e responde `GET /health`. Cada usuario tem o seu: na nuvem, o
 * container que o `apps/box-controller` cria quando o usuario nasce, com a tela do computador (ADR 0065); no computador do dono, o
 * modo `local`, com acesso completo e sem tela.
 */
async function bootstrap(): Promise<void> {
  const config = readConfig();
  let box: Box | undefined;
  // Por onde todo navegador do box sai, o da tela e os das execucoes: nada de endereco interno, de loopback nem de metadados.
  // Na nuvem ele se encadeia no proxy da lista (ADR 0084): aqui sem DNS, so os literais e os nomes internos.
  const proxy = await startFilterProxy({
    ...(config.egressProxy ? { upstream: config.egressProxy } : {}),
    onRefused: ({ host, port }, reason) => console.warn(`[agent-box] navegador: recusado ${host}:${port} (${reason})`),
  });
  // A tela do computador (ADR 0065): sobe junto, sem segurar o box, e se cuida sozinha (o que cai volta).
  const screen = config.screen
    ? new ComputerScreen({ env: process.env, chromiumPath: config.chromiumPath ?? "chromium", proxyUrl: proxy.url, sandbox: config.browserSandbox })
    : undefined;
  if (config.tools.enabled) {
    box = new Box({
      ...(screen ? { screen, controlGraceMs: config.controlGraceMs } : {}),
      workspaceRoot: config.workspaceRoot,
      layout: config.layout,
      stateRoot: config.stateRoot,
      idleMs: config.idleMs,
      maxRuns: config.maxRuns,
      browser: { executablePath: config.chromiumPath, proxyUrl: proxy.url, sandbox: config.browserSandbox },
      ...(config.egressProxy ? { egressProxy: config.egressProxy } : {}),
    });
    await box.init();
    await screen?.start();
    const since = Date.now();
    void screen?.ready().then(
      () => console.log(`[agent-box] tela pronta em ${Date.now() - since} ms`),
      (error: unknown) => console.warn(`[agent-box] ${error instanceof Error ? error.message : String(error)}`),
    );
    // O navegador de uma execucao cuja posse venceu parada morre aqui: a posse so e conferida quando alguem chama o box.
    box.startSweeper(60_000);
    const removed = await sweepState(statePathsAt(config.stateRoot), config.journalTtlMs, Date.now());
    if (removed > 0) console.log(`[agent-box] ${removed} pasta(s) antigas do diario, das saidas longas e pessoais removidas`);
  } else {
    console.warn(`[agent-box] ferramentas desligadas: ${config.tools.reason}`);
  }
  // Quem ve a tela pelo app (ADR 0065): so com tela, com a credencial que o auth assina.
  const viewer = screen ? { vncSocket: screen.vncSocket, status: () => screen.status() } : undefined;
  const service = createAgentBox({
    host: config.host,
    port: config.port,
    box,
    // As chaves do auth sao buscadas quando o primeiro token chega, e de novo quando aparece uma desconhecida (a chave foi trocada).
    authKeys: createAuthPublicKeys({ fetchJwks: jwksFetcher(config.authJwksUrl as string) }),
    ownerUserId: config.ownerUserId,
    ...(viewer ? { viewer } : {}),
  });
  const port = await service.listen();
  const where = config.layout.kind === "local" ? `modo local, acesso completo a partir de ${config.layout.folder}` : `workspace ${config.workspaceRoot}`;
  console.log(`[agent-box] pronto em ${config.host}:${port}${box ? ` (${where}, boot ${box.bootId})` : " (so /health)"}`);

  let closing = false;
  const shutdown = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    await service.close();
    await box?.close();
    // O navegador fecha com calma: e assim que os cookies vao para o volume antes de o conteiner sair.
    await screen?.stop();
    await proxy.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

bootstrap().catch((error: unknown) => {
  console.error(`[agent-box] nao subiu: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
