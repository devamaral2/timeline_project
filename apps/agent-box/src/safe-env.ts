/**
 * O ambiente que um processo filho do box recebe: o minimo para achar o `git` e o navegador, nunca o segredo do box
 * (`AGENT_BOX_TOKEN_SECRET`) nem o da tela (`AGENT_BOX_SCREEN_SECRET`). Vale para o `bash` do coder e para o navegador (`@playwright/mcp`).
 */
const INHERITED_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "TZ", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
const INHERITED_ENV_PREFIXES = ["PLAYWRIGHT_", "npm_config_", "NPM_CONFIG_"];

export function inheritedEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const inherited: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (INHERITED_ENV.includes(name) || INHERITED_ENV_PREFIXES.some((prefix) => name.startsWith(prefix))) inherited[name] = value;
  }
  return inherited;
}
