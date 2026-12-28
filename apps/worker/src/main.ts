import { checkProviderKey, freeUsageSettings, readModelState } from "@repo/agents";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { openUpToDateAppDatabase, SqliteProjectQuery, SqliteWritePermissionStore } from "@repo/domain/persistence";
import { loadRootEnv, Logger, maskLogPatterns } from "@repo/runtime";
import { maskSecrets } from "@repo/sanitizer";
import { getWorkerEnv } from "./config/env";
import { takeVaultKeyring } from "./config/vault-keyring";
import { createAgentsContext } from "./agents";
import { createAdminCheck } from "./agents/auth-internal/admin-check";
import { modelStateSources } from "./agents/model-choice/person-models";
import { createFreeSchemaModel, createWorkerFreeModel } from "./agents/free-model/free-model";
import { loadGeneralAgentEnvironment } from "./agents/general-agent/environment";
import { createRunStopNotice } from "./agents/run-token/run-stop-notice";
import { createDomainContext } from "./domain";
import { createHttpKeyChecker } from "./domain/vault-key-check/key-checker";
import { createWorkerRuntime } from "./runtime/worker-runtime";

/**
 * O worker, o segundo container do pod da API (ADR 0058): jobs dos agentes e jobs deterministicos do dominio. Os dois bancos
 * ja foram migrados por `scripts/db/migrate.cjs`, uma vez, antes de este processo subir: aqui so se abrem (e se recusa o que esta
 * pendente).
 */
async function bootstrap(): Promise<void> {
  // Primeiro de tudo: o que a subida escreve no log tambem sai sem segredos (#540).
  maskLogPatterns(maskSecrets);
  // Antes de qualquer coisa que leia process.env.
  loadRootEnv();
  const env = getWorkerEnv();
  const logger = new Logger("Worker");
  // A chave do modelo barato so segue pela config, ate a porta: fora do ambiente ela nao alcanca processo filho.
  delete process.env.FREE_MODEL_API_KEY;
  // Sem o modelo ou o limite, nao ha uso gratis (spec #436). Sem a chave a API, que nao a recebe, ainda conta o pedido como gratis
  // e ele falha aqui: o terminal avisa dos dois.
  const free = freeUsageSettings(process.env);
  if (free.warning) logger.warn(free.warning);
  else if (!env.freeModel.apiKey) logger.warn("Uso grátis configurado sem FREE_MODEL_API_KEY no worker: os pedidos grátis vão falhar");
  // A privada do vault tambem: vira o chaveiro aqui e sai do ambiente.
  const vaultKeyring = takeVaultKeyring(process.env, logger);

  const appDatabase = openUpToDateAppDatabase(env.appDatabasePath);
  let agentsDatabase: ReturnType<typeof openUpToDateAgentsDatabase>;
  try {
    agentsDatabase = openUpToDateAgentsDatabase(env.agentsDatabasePath);
  } catch (error) {
    appDatabase.close();
    throw error;
  }

  // Os papeis, as skills e o `config/mcp.json` do agente geral sao lidos na partida: um arquivo que falta derruba a subida, e nao a
  // primeira execucao. Os MCPs externos usam a chave de cada pessoa, do vault: nada do ambiente chega a eles.
  let generalAgent: Awaited<ReturnType<typeof loadGeneralAgentEnvironment>>;
  try {
    generalAgent = await loadGeneralAgentEnvironment({
      ...env.agentRun,
      authInternalUrl: env.authInternalUrl,
      authServiceUrl: env.authServiceUrl,
      authCredentialFile: env.authCredentialFile,
      writePermissions: new SqliteWritePermissionStore(appDatabase),
    });
  } catch (error) {
    agentsDatabase.close();
    appDatabase.close();
    throw error;
  }

  const agentsStore = new AgentsStore(agentsDatabase, { leaseMs: env.agentsLeaseMs, cancelPollMs: env.agentsCancelPollMs, defaultProject: (userId) => new SqliteProjectQuery(appDatabase).defaultProjectId(userId), warn: (message) => logger.warn(message) });

  const modelSources = modelStateSources(agentsStore, appDatabase);

  const isAdmin = createAdminCheck({ url: env.authInternalUrl, credentialFile: env.authCredentialFile, warn: (message) => logger.warn(message) });
  // O token por execucao deixa de valer quando ela para (ADR 0087): so ha token onde ha porta interna.
  const onRunStopped = env.authInternalUrl
    ? createRunStopNotice({ url: env.authInternalUrl, credentialFile: env.authCredentialFile, warn: (message) => logger.warn(message) })
    : undefined;
  const runtime = createWorkerRuntime({
    contexts: [
      createAgentsContext({
        store: agentsStore,
        appDatabase,
        logger,
        pollMs: env.agentsPollMs,
        concurrency: env.agentsConcurrency,
        aliveFile: env.aliveFile,
        onRunStopped,
        reportedRunsSweepMs: env.deploySweepMs,
        generalAgent,
        scheduled: { sweepMs: env.scheduledSweepMs },
        freeModel: createWorkerFreeModel(env.freeModel, logger),
        freeSchema: createFreeSchemaModel(env.freeModel),
        // O administrador (#492, #461): o auth diz o papel, pela porta interna; sem ela (producao antes do #469) vale a regra comum, e o log diz.
        isAdmin,
        freeUsage: {
          apiKey: env.freeModel.apiKey,
          settings: free.settings,
          isAdmin,
        },
        vaultKeyring,
      }),
      createDomainContext({
        database: appDatabase,
        logger,
        // A chave do ai-memory e conferida no mesmo endereco em que ela e usada, o versionado em `config/mcp.json`.
        vault: {
          keyring: vaultKeyring,
          checker: createHttpKeyChecker({ aiMemoryUrl: generalAgent.mcp?.specs.get("ai-memory")?.url, providers: async (name, value, userId) => checkProviderKey(name, value, { custom: await modelSources.customProvider(userId, name) }) }),
          onAccepted: (userId) => readModelState(modelSources, userId),
        },
      }),
    ],
    databases: [agentsDatabase, appDatabase],
    logger,
  });

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await runtime.close();
      process.exit(0);
    } catch (error) {
      logger.error(`Worker nao encerrou limpo: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    }
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await runtime.start();
  logger.log(`Worker pronto (app.db ${env.appDatabasePath}, agents.db ${env.agentsDatabasePath})`);
}

bootstrap().catch((error: unknown) => {
  new Logger("Worker").error(`Worker nao subiu: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
