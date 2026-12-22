import { agentsDatabasePath } from "@repo/agents/store";
import { assertLocalBind, loadRootEnv, Logger } from "@repo/runtime";
import { getDatabaseEnv, getServerEnv } from "./config/env";
import { createApiRuntime } from "./server/composition-root";

/**
 * Bind em 127.0.0.1 por padrao: em producao o backend nao e exposto para fora
 * do servidor, e quem fala com ele e o Next, na mesma maquina, via rewrite de
 * /api/*.
 *
 * `API_HOST=0.0.0.0` abre a porta para a rede: e o que o container usa, e la quem
 * limita o acesso e a NetworkPolicy (`ops/production/apps.template.yaml`). Fora do cluster o bind so pode ser o da
 * maquina (`assertLocalBind`): o celular e o navegador entram pelo auth.
 */
async function bootstrap(): Promise<void> {
  // Antes de qualquer coisa que leia process.env — os gateways resolvem as
  // chaves do OpenRouter no construtor, durante a criacao dos providers.
  loadRootEnv();

  // Os arquivos SQLite (ADR 0024): `scripts/db/migrate.cjs` migra `app.db` e `agents.db` uma vez, antes da API e do
  // worker (ADR 0058), e a API os abre ja migrados (recusa o que esta pendente), sem disputar o schema com o worker.
  const databasePath = getDatabaseEnv().API_DATABASE_PATH;

  const { API_PORT, API_HOST } = getServerEnv();
  // A API confia na identidade que o auth manda e nao tem segredo para conferir quem chama (#470): fora do cluster, so a maquina.
  assertLocalBind("API_HOST", API_HOST);
  const runtime = await createApiRuntime({
    databasePath,
    databaseMode: "existing",
    agentsDatabasePath: agentsDatabasePath(),
  });

  const shutdown = async (): Promise<void> => {
    await runtime.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  try {
    await runtime.start();
    await runtime.fastify.listen({ port: API_PORT, host: API_HOST });
  } catch (error) {
    // Uma falha no startup fecha o que ja subiu, em vez de deixar o processo de pe.
    await runtime.close().catch(() => undefined);
    throw error;
  }
  new Logger("Bootstrap").log(`API ouvindo em http://${API_HOST}:${API_PORT}`);
}

void bootstrap();
