/**
 * O ambiente que um servidor MCP stdio do papel recebe: o minimo para achar o `npx` (o navegador e do box, ticket 417), nunca as chaves do worker
 * (as dos provedores, `AGENT_RUN_TOKEN_SECRET`, os bancos...). O que o servidor precisa de segredo vem do `env` da entrada dele
 * em `config/mcp.json`, com os `${VAR}` trocados.
 */
const INHERITED_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "TZ", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
const INHERITED_ENV_PREFIXES = ["npm_config_", "NPM_CONFIG_"];

export function inheritedEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const inherited: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (INHERITED_ENV.includes(name) || INHERITED_ENV_PREFIXES.some((prefix) => name.startsWith(prefix))) inherited[name] = value;
  }
  return inherited;
}
