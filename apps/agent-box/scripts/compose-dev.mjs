#!/usr/bin/env node
// O box com tela no computador de desenvolvimento (ADR 0065): sobe o compose do box para o dono da worktree, com o segredo das
// ferramentas derivado do mestre, sem o mostrar. A tela nao tem segredo: o box a confere pelo JWKS do auth desta maquina.
//
//   pnpm secrets:exec -- node apps/agent-box/scripts/compose-dev.mjs            # up --build -d
//   pnpm secrets:exec -- node apps/agent-box/scripts/compose-dev.mjs down       # outro comando do compose
//
// Para o `pnpm dev` usar este box (a pagina Computador e o agente), ponha no `.env.local`:
//   AGENT_LOCAL_BOX_URL=http://127.0.0.1:3900
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const compose = resolve(dirname(fileURLToPath(import.meta.url)), "../compose.yaml");

const fail = (why) => {
  console.error(`[agent-box] ${why}`);
  process.exit(1);
};

const master = process.env.AGENT_BOX_MASTER_SECRET;
if (!master || master.length < 32) fail("sem AGENT_BOX_MASTER_SECRET: rode por `pnpm secrets:exec --`");
const owner = process.env.AGENT_BOX_LOCAL_OWNER_USER_ID?.trim() || process.env.MCP_OWNER_USER_ID?.trim();
if (!owner) fail("sem dono: defina AGENT_BOX_LOCAL_OWNER_USER_ID (ou o MCP_OWNER_USER_ID da worktree)");

let tokenSecret;
try {
  const { deriveUserBoxSecret } = require("../../../packages/runtime/dist/user-box.js");
  tokenSecret = deriveUserBoxSecret(master, owner);
} catch {
  fail("o @repo/runtime ainda nao foi compilado (pnpm turbo run build --filter=@repo/runtime)");
}

const { AGENT_BOX_MASTER_SECRET: _master, OP_SERVICE_ACCOUNT_TOKEN: _op, ...inherited } = process.env;
const args = process.argv.slice(2);
// O auth do `pnpm dev` escuta no host: o box o alcanca por host.docker.internal (extra_hosts do compose).
const authPort = process.env.AUTH_PORT || "3002";
const jwksUrl = `http://host.docker.internal:${authPort}/.well-known/jwks.json`;
const result = spawnSync("docker", ["compose", "-f", compose, ...(args.length > 0 ? args : ["up", "--build", "-d"])], {
  stdio: "inherit",
  env: {
    ...inherited,
    AGENT_BOX_TOKEN_SECRET: tokenSecret,
    AGENT_BOX_OWNER_USER_ID: owner,
    AGENT_BOX_AUTH_JWKS_URL: jwksUrl,
    AGENT_BOX_PORT: process.env.AGENT_BOX_COMPOSE_PORT || "3900",
  },
});
process.exit(result.status ?? 1);
