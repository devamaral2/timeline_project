#!/usr/bin/env node
// O box com tela no computador de desenvolvimento (ADR 0065): sobe o compose do box para o dono da worktree. A tela e o token por
// execucao nao tem segredo combinado: o box os confere pelo JWKS do auth desta maquina.
//
//   node apps/agent-box/scripts/compose-dev.mjs            # up --build -d
//   node apps/agent-box/scripts/compose-dev.mjs down       # outro comando do compose
//
// Para o `pnpm dev` usar este box (a pagina Computador e o agente), ponha no `.env.local` o endereco que ele diz no fim e reinicie:
//   AGENT_LOCAL_BOX_URL=http://127.0.0.1:<porta>
// A porta e a do box local da worktree mais 1000 (AGENT_BOX_COMPOSE_PORT a troca). O auth so atende o loopback, que o conteiner nao
// alcanca: as chaves publicas dele sao lidas aqui e entregues por `compose.dev.yaml`. Se o auth trocar de chave, suba de novo.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { boxInheritedEnv, resolveLocalOwner } from "./local-owner.mjs";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Um projeto do compose por worktree, com o volume dele: subir o de uma nao troca o computador da outra.
const project = ["braid-agent-box", process.env.WORKTREE_SLUG].filter(Boolean).join("-");
const files = ["compose.yaml", "compose.dev.yaml"].flatMap((file) => ["-f", resolve(appDir, file)]);

const fail = (why) => {
  console.error(`[agent-box] ${why}`);
  process.exit(1);
};

const args = process.argv.slice(2);
/** Subir pede o dono e as chaves do auth; parar, ver o log e o resto do compose, nao: funcionam com o `pnpm dev` parado. */
const starting = args.length === 0 || args[0] === "up";
// O dono e o usuario que o auth devolve para a chave de acesso que esta maquina guarda (BRAID_OWNER_ACCESS_KEY, local-owner.mjs).
const { owner, reason } = starting ? await resolveLocalOwner(process.env) : { owner: "-" };
if (!owner) fail(`sem dono: ${reason}`);

// O box nao herda o acesso de nenhum Environment do 1Password (`AUTH_OP_…`, `WORKER_OP_…`, …), a chave do modelo da conferencia nem a
// chave do dono: so o que e dele.
const inherited = boxInheritedEnv(process.env);
const authUrl = `http://127.0.0.1:${process.env.AUTH_PORT || 3002}/.well-known/jwks.json`;
const publicKeys = starting
  ? await fetch(authUrl, { signal: AbortSignal.timeout(5_000) })
      .then((response) => (response.ok ? response.json() : undefined))
      .catch(() => undefined)
  : { keys: [] };
if (starting && !publicKeys?.keys?.length) fail(`o auth nao entregou as chaves publicas em ${authUrl}`);
const port = process.env.AGENT_BOX_COMPOSE_PORT || String(Number(process.env.AGENT_BOX_PORT || 3800) + 1000);
const result = spawnSync("docker", ["compose", "-p", project, ...files, ...(args.length > 0 ? args : ["up", "--build", "-d"])], {
  stdio: "inherit",
  env: {
    ...inherited,
    AGENT_BOX_OWNER_USER_ID: owner,
    AGENT_BOX_AUTH_JWKS_URL: "http://auth-keys:8080/",
    AGENT_BOX_DEV_JWKS: JSON.stringify(publicKeys),
    AGENT_BOX_PORT: port,
  },
});
if (result.status === 0 && starting) console.log(`[agent-box] no .env.local: AGENT_LOCAL_BOX_URL=http://127.0.0.1:${port}`);
process.exit(result.status ?? 1);
