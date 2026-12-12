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

/** Variaveis que o `claude` le do ambiente e que mudariam quem paga ou para onde ele fala. */
const CREDENTIAL_PREFIXES = ["ANTHROPIC_"];
/** As da sessao do Claude Code que tenha subido a API (uma worktree aberta de dentro dele, por exemplo). */
const SESSION_PREFIX = "CLAUDE";
/** A conta escolhida continua valendo: e ela que diz qual login o `claude` usa. */
const KEPT = new Set(["CLAUDE_CONFIG_DIR"]);
/** Os segredos e a configuracao da propria API: o Claude Code roda comandos, e nada disso e dele. */
const SECRET = /(^|_)(KEY|TOKEN|SECRET|PASSWORD|PASSWD|SENHA|CREDENTIALS?)(_|$)/i;
const API_PREFIXES = ["API_", "AUTH_", "MCP_", "HERMES_", "OPENROUTER_", "OPENAI_", "JEV_", "AI_", "AGENT_", "BRAID_", "DATABASE_"];
/** O carregador do `tsx` e o modo da API nao sao do processo filho. */
const NODE_KEYS = new Set(["NODE_ENV", "NODE_OPTIONS"]);

/**
 * O ambiente do `claude` que a API abre: o do processo, sem nenhuma credencial da Anthropic (com a
 * `ANTHROPIC_API_KEY` do modo modelo ele cobraria a chave em vez de usar a assinatura), sem as variaveis de uma
 * sessao do Claude Code que tenha aberto a API e sem os segredos da API.
 */
export function claudeChildEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (KEPT.has(key)) {
      env[key] = value;
      continue;
    }
    if (CREDENTIAL_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    if (key.startsWith(SESSION_PREFIX)) continue;
    if (NODE_KEYS.has(key)) continue;
    if (API_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    if (SECRET.test(key)) continue;
    env[key] = value;
  }
  return env;
}
