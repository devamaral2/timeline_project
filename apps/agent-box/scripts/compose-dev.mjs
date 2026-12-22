#!/usr/bin/env node
// O box com tela no computador de desenvolvimento (ADR 0065): sobe o compose do box para o dono da worktree. A tela e o token por
// execucao nao tem segredo combinado: o box os confere pelo JWKS do auth desta maquina.
//
//   node apps/agent-box/scripts/compose-dev.mjs            # up --build -d
//   node apps/agent-box/scripts/compose-dev.mjs down       # outro comando do compose
//
// Para o `pnpm dev` usar este box (a pagina Computador e o agente), ponha no `.env.local`:
//   AGENT_LOCAL_BOX_URL=http://127.0.0.1:3900
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const compose = resolve(dirname(fileURLToPath(import.meta.url)), "../compose.yaml");

const fail = (why) => {
  console.error(`[agent-box] ${why}`);
  process.exit(1);
};

const owner = process.env.AGENT_BOX_LOCAL_OWNER_USER_ID?.trim() || process.env.MCP_OWNER_USER_ID?.trim();
if (!owner) fail("sem dono: defina AGENT_BOX_LOCAL_OWNER_USER_ID (ou o MCP_OWNER_USER_ID da worktree)");

// O box nao herda o acesso de nenhum Environment do 1Password (`AUTH_OP_…`, `WORKER_OP_…`, …): so o que e dele.
const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/(^|_)OP_(SERVICE_ACCOUNT_TOKEN|ENVIRONMENT_ID)$/.test(name)));
const args = process.argv.slice(2);
// O auth do `pnpm dev` escuta no host: o box o alcanca por host.docker.internal (extra_hosts do compose).
const authPort = process.env.AUTH_PORT || "3002";
const jwksUrl = `http://host.docker.internal:${authPort}/.well-known/jwks.json`;
const result = spawnSync("docker", ["compose", "-f", compose, ...(args.length > 0 ? args : ["up", "--build", "-d"])], {
  stdio: "inherit",
  env: {
    ...inherited,
    AGENT_BOX_OWNER_USER_ID: owner,
    AGENT_BOX_AUTH_JWKS_URL: jwksUrl,
    AGENT_BOX_PORT: process.env.AGENT_BOX_COMPOSE_PORT || "3900",
  },
});
process.exit(result.status ?? 1);
