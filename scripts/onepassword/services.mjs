/**
 * O que cada processo do `pnpm dev` recebe do 1Password (#457). O carregador le uma vez, no topo; o `dev` de cada app passa por
 * `service.mjs`, que tira do ambiente o que nao e da lista dele e todo par de acesso. O que nao vem do 1Password (enderecos,
 * portas, a configuracao da worktree) passa inteiro.
 */
import { isAccessName } from "./access.mjs";
import { API_COPY, ENVIRONMENTS, READABLE_NAMES } from "./environments.mjs";

export const DEV_SERVICES = Object.freeze({
  web: [],
  // A API recebe de worker_dev so a copia que nao e segredo (#489).
  api: [...API_COPY],
  auth: [...ENVIRONMENTS.auth_dev],
  worker: [...ENVIRONMENTS.worker_dev],
  // O MCP nao tem segredo proprio: so a configuracao versionada (porta, enderecos).
  mcp: [],
  // O box local e de um usuario so e confere o token pelo JWKS do auth, sem segredo combinado: nenhum nome da lista.
  "agent-box": [],
});

export function serviceEnv(service, env) {
  if (!Object.hasOwn(DEV_SERVICES, service)) throw new Error(`[1Password] servico desconhecido: '${service}'`);
  const own = new Set(DEV_SERVICES[service]);
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !isAccessName(name) && (!READABLE_NAMES.has(name) || own.has(name))),
  );
}
