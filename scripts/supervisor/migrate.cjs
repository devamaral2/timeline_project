#!/usr/bin/env node
/**
 * O passo de migrations do entrypoint (#350): aplica as migrations de `app.db` (o `api.sqlite`) e depois as de
 * `agents.db`, uma vez, antes de a API e o worker subirem. Os dois so abrem os arquivos ja migrados (e recusam o que esta
 * pendente), entao nenhuma corrida de migration acontece na subida.
 *
 * Os pacotes saem do `dist` resolvido a partir de `apps/worker`, que depende dos dois: no container nao ha
 * `node_modules` na raiz, so nos apps. Sem argumentos; os caminhos vem de `API_DATABASE_PATH` e `AGENTS_DATABASE_PATH`.
 */
const { createRequire } = require("node:module");
const { join, resolve } = require("node:path");

const root = resolve(__dirname, "../..");
const fromWorker = createRequire(join(root, "apps/worker/package.json"));

const { loadRootEnv } = fromWorker("@repo/runtime");
// Fora do container (desenvolvimento) o `.env.local` da raiz vale; o ambiente do processo continua ganhando dele.
loadRootEnv(root);

const { appDatabasePath, openAppDatabase } = fromWorker("@repo/domain/persistence");
const { agentsDatabasePath, openAgentsDatabase } = fromWorker("@repo/agents/store");

const log = (message) => console.log(`[migrate] ${message}`);

try {
  const appPath = appDatabasePath();
  log(`app.db ${appPath}`);
  openAppDatabase(appPath, { log }).close();

  const agentsPath = agentsDatabasePath();
  log(`agents.db ${agentsPath}`);
  openAgentsDatabase(agentsPath, log).close();

  log("pronto");
} catch (error) {
  console.error(`[migrate] falhou: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
