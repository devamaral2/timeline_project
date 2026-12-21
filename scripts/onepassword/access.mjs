/**
 * O par de acesso de cada Environment (spec #430): o token da Service Account e o id do Environment, com o prefixo do servico.
 * `auth_dev` usa `AUTH_OP_…`, `worker_dev` usa `WORKER_OP_…`, e assim por diante. O par sem prefixo era o do Environment antigo,
 * que saiu (#461): nada o aceita. Sem dependencias.
 */

/** `auth_dev` → `AUTH`, `transcriber_prod` → `TRANSCRIBER`. */
export const accessPrefix = (environmentName) => environmentName.split("_")[0].toUpperCase();

export function accessNames(prefix = "") {
  const head = prefix ? `${prefix}_` : "";
  return { token: `${head}OP_SERVICE_ACCOUNT_TOKEN`, environmentId: `${head}OP_ENVIRONMENT_ID` };
}

/** Qualquer par, com qualquer prefixo: nenhum app recebe um. */
export const isAccessName = (name) => /^([A-Z][A-Z0-9]*_)?OP_(SERVICE_ACCOUNT_TOKEN|ENVIRONMENT_ID)$/.test(name);

export function withoutAccess(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !isAccessName(name)));
}
