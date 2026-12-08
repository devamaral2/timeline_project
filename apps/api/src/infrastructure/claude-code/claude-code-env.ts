import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getServerEnv, type ServerEnv } from "../../config/env";

/**
 * O dono desta maquina (`MCP_OWNER_USER_ID`, o mesmo usuario que o MCP representa): o `claude` roda com as permissoes
 * dele, entao so os pedidos dele chegam ao Claude Code da assinatura, com ou sem as ferramentas da agenda ligadas.
 */
export function claudeCodeOwner(env: ServerEnv = getServerEnv()): string | undefined {
  return env.MCP_OWNER_USER_ID;
}

/**
 * O Claude Code com a assinatura esta ligado neste ambiente (ADR 0037): `BRAID_CLAUDE_CODE=on` liga em qualquer um,
 * `off` desliga; sem valor, so em desenvolvimento, porque so ali a API roda na maquina em que o `claude` tem login.
 * Sem o dono conhecido ([claudeCodeOwner]) nunca liga: nao haveria a quem restringir os comandos que ele roda.
 */
export function claudeCodeEnabled(env: ServerEnv = getServerEnv()): boolean {
  if (!claudeCodeOwner(env)) return false;
  if (env.BRAID_CLAUDE_CODE) return env.BRAID_CLAUDE_CODE === "on";
  return env.NODE_ENV === "development";
}

/** A pasta em que cada conversa trabalha: a configurada, ou `~/Documents/projects` quando existe, ou a pasta pessoal. */
export function claudeCodeCwd(env: ServerEnv = getServerEnv(), home: string = homedir()): string {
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
