import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * O que o Claude Code da assinatura le do ambiente (ADR 0037). Cada app passa o que ja leu (`ServerEnv` da API serve como
 * esta), ou o pacote o le de `process.env` por `claudeCodeEnvFrom`.
 */
export interface ClaudeCodeEnv {
  /** O usuario dono desta maquina (o mesmo que o MCP representa). */
  MCP_OWNER_USER_ID?: string | undefined;
  /** `on` liga em qualquer ambiente, `off` desliga; sem valor, so em desenvolvimento. */
  BRAID_CLAUDE_CODE?: "on" | "off" | undefined;
  /** O executavel do `claude`; sem valor, o do PATH. */
  BRAID_CLAUDE_EXECUTABLE?: string | undefined;
  /** A pasta em que cada conversa trabalha. */
  BRAID_CLAUDE_CWD?: string | undefined;
  NODE_ENV?: string | undefined;
}

/** O executavel que o `claude` usa quando `BRAID_CLAUDE_EXECUTABLE` nao diz outro. */
export const DEFAULT_CLAUDE_EXECUTABLE = "claude";

/**
 * Le o ambiente do Claude Code de `source` (por padrao, `process.env`). Uma chave sem valor (`BRAID_CLAUDE_CODE=` num
 * `.env`) vale como ausente; `BRAID_CLAUDE_CODE` nao diferencia maiusculas e um valor que nao e `on` nem `off` desliga, em
 * vez de impedir o processo de subir (a mesma regra da API).
 */
export function claudeCodeEnvFrom(source: Record<string, string | undefined> = process.env): ClaudeCodeEnv & { BRAID_CLAUDE_EXECUTABLE: string } {
  const read = (key: string) => (source[key] === "" ? undefined : source[key]);
  const toggle = read("BRAID_CLAUDE_CODE")?.trim().toLowerCase();
  return {
    MCP_OWNER_USER_ID: read("MCP_OWNER_USER_ID"),
    ...(toggle === undefined ? {} : { BRAID_CLAUDE_CODE: toggle === "on" ? "on" : "off" }),
    BRAID_CLAUDE_EXECUTABLE: read("BRAID_CLAUDE_EXECUTABLE") ?? DEFAULT_CLAUDE_EXECUTABLE,
    BRAID_CLAUDE_CWD: read("BRAID_CLAUDE_CWD"),
    NODE_ENV: read("NODE_ENV"),
  };
}

/**
 * O dono desta maquina (`MCP_OWNER_USER_ID`, o mesmo usuario que o MCP representa): o `claude` roda com as permissoes
 * dele, entao so os pedidos dele chegam ao Claude Code da assinatura, com ou sem as ferramentas da agenda ligadas.
 */
export function claudeCodeOwner(env: ClaudeCodeEnv = claudeCodeEnvFrom()): string | undefined {
  return env.MCP_OWNER_USER_ID;
}

/**
 * O Claude Code com a assinatura esta ligado neste ambiente (ADR 0037): `BRAID_CLAUDE_CODE=on` liga em qualquer um,
 * `off` desliga; sem valor, so em desenvolvimento, porque so ali a API roda na maquina em que o `claude` tem login.
 * Sem o dono conhecido ([claudeCodeOwner]) nunca liga: nao haveria a quem restringir os comandos que ele roda.
 */
export function claudeCodeEnabled(env: ClaudeCodeEnv = claudeCodeEnvFrom()): boolean {
  if (!claudeCodeOwner(env)) return false;
  if (env.BRAID_CLAUDE_CODE) return env.BRAID_CLAUDE_CODE === "on";
  return env.NODE_ENV === "development";
}

/** A pasta em que cada conversa trabalha: a configurada, ou `~/Documents/projects` quando existe, ou a pasta pessoal. */
export function claudeCodeCwd(env: ClaudeCodeEnv = claudeCodeEnvFrom(), home: string = homedir()): string {
  if (env.BRAID_CLAUDE_CWD) return env.BRAID_CLAUDE_CWD;
  const projects = join(home, "Documents", "projects");
  return existsSync(projects) ? projects : home;
}

/**
 * O que o `claude` recebe do ambiente da API: so o que ele precisa para rodar, achar o login e falar com a rede. Tudo o mais
 * fica de fora, de proposito: uma lista de bloqueio deixaria passar o segredo que ninguem lembrou de nomear (`STRIPE_*`, `GH_*`,
 * a chave de um provedor novo), e o Claude Code roda comandos. Precisando de mais uma variavel, ela entra aqui, de caso pensado.
 */
const ALLOWED = new Set([
  // Quem e e onde esta: o `claude` acha o login em `~/.claude`, e os comandos que ele roda precisam de shell e PATH.
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TERM",
  "COLORTERM",
  "LANG",
  "LANGUAGE",
  "TZ",
  "TMPDIR",
  "TMP",
  "TEMP",
  // A conta escolhida continua valendo: e ela que diz qual login o `claude` usa.
  "CLAUDE_CONFIG_DIR",
  // O agente de chaves do dono (git por ssh). O barramento da sessao (D-Bus, cofre de senhas do sistema) e as variaveis da
  // sessao grafica (`DISPLAY`, `WAYLAND_DISPLAY`) ficam de fora: o login do `claude` esta em `~/.claude`, e os comandos que ele
  // roda nao devem alcançar o cofre nem a tela do dono.
  "SSH_AUTH_SOCK",
  // A rede: proxy e certificados da maquina.
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
]);
/** Familias inteiras que nao guardam segredo: a localidade (`LC_*`) e as pastas da sessao (`XDG_*`). */
const ALLOWED_PREFIXES = ["LC_", "XDG_"];

/**
 * O ambiente do `claude` que a API abre: so a lista de permissao acima, tirada do ambiente do processo. Por isso ficam de fora a
 * `ANTHROPIC_API_KEY` do modo modelo (com ela o `claude` cobraria a chave em vez de usar a assinatura), as variaveis de uma
 * sessao do Claude Code que tenha aberto a API (`CLAUDECODE`, `CLAUDE_CODE_*`), o `NODE_OPTIONS` do carregador e todo
 * segredo ou configuracao da propria API.
 */
export function claudeChildEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (ALLOWED.has(key) || ALLOWED_PREFIXES.some((prefix) => key.startsWith(prefix))) env[key] = value;
  }
  return env;
}
