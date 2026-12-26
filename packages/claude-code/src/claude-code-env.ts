import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type MachineOwner, machineOwnerKeyFrom, sharedMachineOwner } from "@repo/runtime/machine-owner";

/**
 * O que o Claude Code da assinatura le do ambiente (ADR 0037). Cada app passa o que ja leu (`ServerEnv` da API serve como
 * esta), ou o pacote o le de `process.env` por `claudeCodeEnvFrom`.
 */
export interface ClaudeCodeEnv {
  /**
   * A chave de acesso (`bak_`) do dono desta maquina: segredo, so do `.env.local`. O dono e o usuario que o auth devolve para ela
   * (`claudeCodeOwner`); sem chave, o Claude Code fica desligado.
   */
  BRAID_OWNER_ACCESS_KEY?: string | undefined;
  /** A porta interna do auth, por onde a chave vira o usuario dono. */
  AUTH_INTERNAL_URL?: string | undefined;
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
    BRAID_OWNER_ACCESS_KEY: machineOwnerKeyFrom(source),
    AUTH_INTERNAL_URL: read("AUTH_INTERNAL_URL"),
    ...(toggle === undefined ? {} : { BRAID_CLAUDE_CODE: toggle === "on" ? "on" : "off" }),
    BRAID_CLAUDE_EXECUTABLE: read("BRAID_CLAUDE_EXECUTABLE") ?? DEFAULT_CLAUDE_EXECUTABLE,
    BRAID_CLAUDE_CWD: read("BRAID_CLAUDE_CWD"),
    NODE_ENV: read("NODE_ENV"),
  };
}

/**
 * O dono desta maquina: o usuario que o auth devolve para a chave de acesso que a maquina guarda (`BRAID_OWNER_ACCESS_KEY`). O
 * `claude` roda com as permissoes dele, entao so os pedidos dele chegam ao Claude Code da assinatura, com ou sem as ferramentas da
 * agenda ligadas. Sem chave, com a chave recusada (revogada, vencida) ou com o auth fora do ar, ninguem: falha fechada. A resposta
 * do auth fica guardada por pouco tempo, entao revogar a chave vale em segundos.
 */
export async function claudeCodeOwner(env: ClaudeCodeEnv = claudeCodeEnvFrom(), owner?: MachineOwner): Promise<string | undefined> {
  return (owner ?? sharedMachineOwner({ BRAID_OWNER_ACCESS_KEY: env.BRAID_OWNER_ACCESS_KEY, AUTH_INTERNAL_URL: env.AUTH_INTERNAL_URL })).resolve();
}

/**
 * O Claude Code com a assinatura esta ligado neste ambiente (ADR 0037): `BRAID_CLAUDE_CODE=on` liga em qualquer um,
 * `off` desliga; sem valor, so em desenvolvimento, porque so ali a API roda na maquina em que o `claude` tem login.
 * Sem a chave de acesso do dono nunca liga: nao haveria a quem restringir os comandos que ele roda. Isto so olha o ambiente; quem
 * e o dono, e se a chave ainda vale, [claudeCodeOwner] pergunta ao auth.
 */
export function claudeCodeEnabled(env: ClaudeCodeEnv = claudeCodeEnvFrom()): boolean {
  if (!machineOwnerKeyFrom({ BRAID_OWNER_ACCESS_KEY: env.BRAID_OWNER_ACCESS_KEY })) return false;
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
  // O agente de chaves do dono (git por ssh). O barramento da sessao (D-Bus, cofre de senhas do sistema), o `XDG_RUNTIME_DIR`
  // (onde vivem o barramento e os soquetes da sessao grafica) e as variaveis da sessao grafica (`DISPLAY`, `WAYLAND_DISPLAY`)
  // ficam de fora: o login do `claude` esta em `~/.claude`, e os comandos que ele roda nao devem alcançar o cofre nem a tela
  // do dono.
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
/** `XDG_*` que nao passam: o barramento e a tela da sessao. */
const DENIED_NAMES = new Set(["XDG_RUNTIME_DIR"]);

/**
 * O ambiente do `claude` que a API abre: so a lista de permissao acima, tirada do ambiente do processo. Por isso ficam de fora a
 * chave de API da Anthropic (com ela o `claude` cobraria a chave em vez de usar a assinatura), as variaveis de uma
 * sessao do Claude Code que tenha aberto a API (`CLAUDECODE`, `CLAUDE_CODE_*`), o `NODE_OPTIONS` do carregador e todo
 * segredo ou configuracao da propria API.
 */
export function claudeChildEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (DENIED_NAMES.has(key)) continue;
    if (ALLOWED.has(key) || ALLOWED_PREFIXES.some((prefix) => key.startsWith(prefix))) env[key] = value;
  }
  return env;
}
