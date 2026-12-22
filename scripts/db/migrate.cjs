#!/usr/bin/env node
/**
 * O passo de migrations (#350, #453): aplica as de `app.db` (o `api.sqlite`) e depois as de `agents.db`, uma vez. Em
 * producao e o `initContainer` `migrate` do pod da API, o unico lugar que migra (ADR 0071): o deploy para o worker antes e so o sobe
 * depois da API pronta, e se o passo falhar a API nao sobe. Em desenvolvimento, `pnpm dev` o roda antes dos dois processos. A API e o worker so abrem arquivos ja migrados
 * (e recusam o que esta pendente), entao nenhuma corrida de migration acontece na subida. Nao precisa de segredo nenhum.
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
