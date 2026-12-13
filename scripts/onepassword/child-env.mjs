const TOKEN_ENV = "OP_SERVICE_ACCOUNT_TOKEN";

/**
 * Ambiente do processo filho do carregador. Com `ONEPASSWORD_SCOPE` (os contratos de runtime e de build: api, auth, mcp,
 * web-build, transcriber) o filho ja recebeu o que o scope pede, e o token da Service Account, que abre o Environment
 * inteiro, nao e dele: ficaria no ambiente do app, do `next build` e de cada script de dependencia. Sem scope (`pnpm dev`,
 * `pnpm secrets:exec`) o token continua: carregadores aninhados (apps/mcp/scripts/dev.mjs, scripts/pipeline) precisam dele.
 *
 * Nao e isolamento: o carregador segue com o token no proprio ambiente, legivel em /proc/<pid>/environ por um processo do
 * mesmo usuario. Tira o token do alcance de um dump de ambiente ou de uma dependencia que le process.env.
 *
 * O scope vem do ambiente do PROPRIO carregador, nao de `env`: loadOnePasswordEnvironment() o remove do ambiente que devolve.
 */
export function childEnv(env, scope = process.env.ONEPASSWORD_SCOPE) {
  if (!scope) return env;
  const { [TOKEN_ENV]: _token, ...rest } = env;
  return rest;
}
