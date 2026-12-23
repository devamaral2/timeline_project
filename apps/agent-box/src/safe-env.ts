/**
 * O ambiente que um processo filho do box recebe: o minimo para achar o `git` e o navegador, sem nenhuma variavel do auth
 * (o JWKS e as chaves do auth nao chegam ao `bash` do coder nem ao navegador).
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

/**
 * As variaveis que fazem o terminal sair pelo proxy dos boxes (ADR 0084), nas duas grafias: o curl so le `http_proxy` em
 * minusculas, o npm e o pnpm leem as `npm_config_*`, e o `NODE_USE_ENV_PROXY` leva o `fetch` do Node junto. O loopback fica de
 * fora: o que o coder sobe no proprio box continua alcancado direto. So vale quando ha proxy configurado; as variaveis de proxy do
 * ambiente de quem roda o box nunca sao herdadas.
 */
export function egressProxyEnv(proxyUrl: string | undefined): Record<string, string> {
  if (!proxyUrl) return {};
  const direct = "localhost,127.0.0.1,::1";
  return {
    HTTP_PROXY: proxyUrl,
    HTTPS_PROXY: proxyUrl,
    http_proxy: proxyUrl,
    https_proxy: proxyUrl,
    npm_config_proxy: proxyUrl,
    npm_config_https_proxy: proxyUrl,
    NO_PROXY: direct,
    no_proxy: direct,
    npm_config_noproxy: direct,
    NODE_USE_ENV_PROXY: "1",
  };
}
