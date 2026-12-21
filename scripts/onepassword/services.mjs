/**
 * O que cada processo do `pnpm dev` recebe do 1Password (#457). O carregador le uma vez, no topo; o `dev` de cada app passa por
 * `service.mjs`, que tira do ambiente o que nao e da lista dele e todo par de acesso. O que nao vem do 1Password (enderecos,
 * portas, a configuracao da worktree) passa inteiro.
 */
import { isAccessName } from "./access.mjs";
import { API_COPY, ENVIRONMENTS, READABLE_NAMES } from "./environments.mjs";
import { scopeKeys } from "./loader.mjs";

const keysOf = (scope) => [...scopeKeys(scope).required, ...scopeKeys(scope).optional];

export const DEV_SERVICES = Object.freeze({
  web: [],
  // A API recebe de worker_dev so a copia que nao e segredo (#489).
  api: [...keysOf("api-runtime"), ...API_COPY],
  auth: [...keysOf("auth-runtime"), ...ENVIRONMENTS.auth_dev],
  // AGENT_LLM_*: o worker as le, e em desenvolvimento elas vem do 1Password, fora do contrato de producao dele.
  worker: [...keysOf("worker-runtime"), ...ENVIRONMENTS.worker_dev, "AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL"],
  // O MCP nao tem segredo proprio: so a configuracao versionada (porta, enderecos).
  mcp: [],
  // O box local e de um usuario so: sem AGENT_BOX_LOCAL_OWNER_USER_ID, o dono dele e o MCP_OWNER_USER_ID (pendente do dono, #431),
  // que e um id e nao um segredo; sem os dois ele nao sobe. O box confere o token pelo JWKS do auth, sem segredo combinado.
  "agent-box": ["MCP_OWNER_USER_ID"],
});

export function serviceEnv(service, env) {
  if (!Object.hasOwn(DEV_SERVICES, service)) throw new Error(`[1Password] servico desconhecido: '${service}'`);
  const own = new Set(DEV_SERVICES[service]);
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !isAccessName(name) && (!READABLE_NAMES.has(name) || own.has(name))),
  );
}
