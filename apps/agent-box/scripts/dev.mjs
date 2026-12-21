// `dev` do box do coder dentro do `pnpm dev` (turbo): o box no MODO LOCAL (ADR 0057), no computador do dono, com acesso completo aos
// arquivos dele a partir de AGENT_BOX_LOCAL_ROOT (padrao: a pasta pessoal), como um harness comum.
//
// O box e de um usuario so: o dono e AGENT_BOX_LOCAL_OWNER_USER_ID, ou, sem ele, o MCP_OWNER_USER_ID da worktree (o id do admin
// dela). Ele confere o token por execucao do auth desta maquina (ADR 0061), com a mesma conferencia da nuvem, pelo JWKS dele
// (AUTH_SERVICE_URL). Enquanto a credencial anterior vale, com o AGENT_BOX_MASTER_SECRET (escopo padrao do 1Password, que o processo
// pai ja carregou) ele tambem recebe o segredo derivado dele. O box nao recebe o segredo mestre.
//
// Sem dono, ou fora da faixa de portas, o box nao sobe, mas este processo sai com 0 para o turbo nao derrubar
// web, API, auth e worker por causa de um servico opcional: sem o box o papel coder roda como researcher.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const skip = (why) => {
  console.warn(`[agent-box] nao iniciou: ${why}; o papel coder roda como researcher.`);
  process.exit(0);
};

// A mesma faixa de `scripts/worktree/lib.sh`: o box de cada worktree escuta numa porta desta faixa.
const port = Number(process.env.AGENT_BOX_PORT || 3800);
if (!(port >= 3800 && port <= 3899)) {
  skip(`AGENT_BOX_PORT=${process.env.AGENT_BOX_PORT} esta fora da faixa 3800-3899 (numa worktree, rode pnpm worktree:provision; na principal, tire o AGENT_BOX_PORT do .env.local)`);
}

/**
 * O id do dono do box local: AGENT_BOX_LOCAL_OWNER_USER_ID, ou o MCP_OWNER_USER_ID que o provisionamento da worktree grava (o id do
 * admin da base dela).
 */
const ownerUserId = () => process.env.AGENT_BOX_LOCAL_OWNER_USER_ID?.trim() || process.env.MCP_OWNER_USER_ID?.trim() || undefined;

const owner = ownerUserId();
if (!owner) skip("sem dono: defina AGENT_BOX_LOCAL_OWNER_USER_ID (ou o MCP_OWNER_USER_ID da worktree)");

const jwksUrl = new URL("/.well-known/jwks.json", process.env.AUTH_SERVICE_URL || `http://127.0.0.1:${process.env.AUTH_PORT || 3002}`).href;

/** A credencial anterior, so com o segredo mestre no ambiente: o segredo do box do dono. */
const oldSecret = () => {
  const master = process.env.AGENT_BOX_MASTER_SECRET;
  if (!master || master.length < 32) return {};
  try {
    const { deriveUserBoxSecret } = require("../../../packages/runtime/dist/user-box.js");
    return { AGENT_BOX_TOKEN_SECRET: deriveUserBoxSecret(master, owner) };
  } catch {
    return skip("o @repo/runtime ainda nao foi compilado (pnpm run dev:prepare)");
  }
};

// O box nao herda o segredo mestre, a raiz da tela, o do MCP do app, o token do 1Password nem a chave do modelo da conferencia: so o
// que e dele.
const {
  AGENT_BOX_MASTER_SECRET: _master, AGENT_BOX_TOKEN_SECRET: _token, AGENT_SCREEN_ROOT_SECRET: _screenRoot, AGENT_RUN_TOKEN_SECRET: _run, OP_SERVICE_ACCOUNT_TOKEN: _op, FREE_MODEL_API_KEY: _freeModel, ...inherited
} = process.env;
// `tsx` do node_modules/.bin do box (o `pnpm run dev` o pos no PATH).
const child = spawn("tsx", ["watch", "src/main.ts"], {
  cwd: appDir,
  stdio: "inherit",
  env: {
    ...inherited,
    AGENT_BOX_MODE: "local",
    AGENT_BOX_PORT: String(port),
    AGENT_BOX_OWNER_USER_ID: owner,
    AGENT_BOX_AUTH_JWKS_URL: jwksUrl,
    ...oldSecret(),
  },
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code, signal) => {
  if (signal || code === 0) process.exit(code ?? 0);
  console.warn("[agent-box] nao iniciou; web, API, auth e worker seguem, e o papel coder roda como researcher. Veja o erro acima.");
  process.exit(0);
});
