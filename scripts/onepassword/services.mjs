/**
 * O que cada processo do `pnpm dev` recebe do 1Password (#457). O carregador le uma vez, no topo; o `dev` de cada app passa por
 * `service.mjs`, que tira do ambiente o que nao e da lista dele e todo par de acesso. O que nao vem do 1Password (enderecos,
 * portas, a configuracao da worktree) passa inteiro.
 */
import { isAccessName } from "./access.mjs";
import { API_COPY, ENVIRONMENTS, OWNER_KEY_NAME, READABLE_NAMES } from "./environments.mjs";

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

/**
 * Quem recebe a chave de acesso do dono da maquina (`BRAID_OWNER_ACCESS_KEY`, ADR 0037): quem precisa saber de quem ela e. A API e o
 * worker perguntam ao auth; o box local so a le no script que o sobe (`apps/agent-box/scripts/local-owner.mjs`, que a tira do
 * ambiente do box). O web, o auth e o MCP nao a recebem.
 */
export const OWNER_KEY_SERVICES = Object.freeze(["api", "worker", "agent-box"]);

export function serviceEnv(service, env) {
  if (!Object.hasOwn(DEV_SERVICES, service)) throw new Error(`[1Password] servico desconhecido: '${service}'`);
  const own = new Set(DEV_SERVICES[service]);
  const ownerKey = OWNER_KEY_SERVICES.includes(service);
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) => !isAccessName(name) && (name !== OWNER_KEY_NAME || ownerKey) && (!READABLE_NAMES.has(name) || own.has(name)),
    ),
  );
}
