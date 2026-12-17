import { readFileSync } from "node:fs";
import type { McpServerConfig, PiMcp } from "./pi-mcp";

/** Um servidor de `config/mcp.json`, validado, com os `${VAR}` ainda por trocar. */
export interface McpServerSpec {
  name: string;
  kind: "stdio" | "http";
  /** A primeira linha dele no prompt do sistema. */
  description: string;
  /** `false`: as tools entram com o nome que o servidor deu (so o `braid`, as tools do dominio); senao, `mcp__<servidor>__<tool>`. */
  prefixTools: boolean;
  /**
   * `readOnly: true` no arquivo: o servidor so le, entao toda tool dele conta como de leitura (replay e codemode), a menos que a
   * propria tool declare `readOnlyHint: false`. Sem a marca, vale o `readOnlyHint: true` de cada tool (P8).
   */
  readOnly: boolean;
  /** O limite de cada chamada de tool; sem valor, o padrao do cliente. */
  timeoutMs?: number;
  entry: McpServerConfig & Record<string, unknown>;
}

export type ResolvedMcpServer =
  | { kind: "http"; url: string; headers?: Record<string, string> }
  | { kind: "stdio"; command: string; args?: string[]; env?: Record<string, string>; cwd?: string };

export type ResolvedServerResult = { ok: true; server: ResolvedMcpServer } | { ok: false; missing: string[] };

type Validate = PiMcp["validateMcpServerConfig"];

/** Le o arquivo `mcpServers`, no formato do `~/.pi/agent/mcp.json`. Uma entrada invalida derruba a leitura. */
export function parseMcpConfig(json: unknown, validate: Validate): Map<string, McpServerSpec> {
  const servers = (json as { mcpServers?: Record<string, unknown> } | null)?.mcpServers;
  if (!servers || typeof servers !== "object") throw new Error('The MCP configuration needs a "mcpServers" object');
  const specs = new Map<string, McpServerSpec>();
  for (const [name, raw] of Object.entries(servers)) {
    const result = validate(name, withCheckableUrl(raw));
    if (result.kind === "invalid") throw new Error(`MCP server "${name}": ${result.error}`);
    // A entrada que fica e a do arquivo, com os `${VAR}`: a URL que vem do ambiente so existe na hora de conectar.
    const entry = raw as McpServerConfig & Record<string, unknown>;
    if (entry.enabled === false) continue;
    const timeout = typeof entry.timeout === "number" ? entry.timeout : undefined;
    specs.set(name, {
      name,
      kind: result.kind,
      description: typeof entry.description === "string" ? entry.description : "",
      prefixTools: entry.prefixTools !== false,
      readOnly: entry.readOnly === true,
      ...(timeout === undefined ? {} : { timeoutMs: timeout * 1000 }),
      entry,
    });
  }
  return specs;
}

/** O validador do pi exige uma URL http(s); uma URL que e so `${VAR}` ainda nao e uma, entao ele a confere com uma de mentira. */
function withCheckableUrl(raw: unknown): unknown {
  const entry = raw as { url?: unknown } | null;
  if (typeof entry?.url === "string" && entry.url.startsWith("${")) return { ...entry, url: "https://placeholder.invalid/mcp" };
  return raw;
}

export function readMcpConfigFile(file: string, validate: Validate): Map<string, McpServerSpec> {
  return parseMcpConfig(JSON.parse(readFileSync(file, "utf8")), validate);
}

const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

/** Troca os `${VAR}` de um texto; o que falta (ou esta vazio, sem padrao) entra em `missing`. */
function expand(text: string, env: Readonly<Record<string, string | undefined>>, missing: Set<string>): string {
  return text.replace(REFERENCE, (_match, name: string, fallback: string | undefined) => {
    const value = env[name];
    if (value !== undefined && value !== "") return value;
    if (fallback !== undefined) return fallback;
    missing.add(name);
    return "";
  });
}

function expandRecord(
  record: Record<string, string> | undefined,
  env: Readonly<Record<string, string | undefined>>,
  missing: Set<string>,
): Record<string, string> | undefined {
  if (!record) return undefined;
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, expand(value, env, missing)]));
}

/** O servidor com os `${VAR}` trocados pelo ambiente. Com variavel faltando, so os nomes delas voltam: nunca um valor. */
export function resolveServer(spec: McpServerSpec, env: Readonly<Record<string, string | undefined>>): ResolvedServerResult {
  const missing = new Set<string>();
  let server: ResolvedMcpServer;
  if (spec.kind === "http") {
    const entry = spec.entry as { url: string; headers?: Record<string, string> };
    const headers = expandRecord(entry.headers, env, missing);
    server = { kind: "http", url: expand(entry.url, env, missing), ...(headers ? { headers } : {}) };
  } else {
    const entry = spec.entry as { command: string; args?: string[]; env?: Record<string, string>; cwd?: string };
    const processEnv = expandRecord(entry.env, env, missing);
    server = {
      kind: "stdio",
      command: expand(entry.command, env, missing),
      ...(entry.args ? { args: entry.args.map((arg) => expand(arg, env, missing)) } : {}),
      ...(processEnv ? { env: processEnv } : {}),
      ...(entry.cwd ? { cwd: expand(entry.cwd, env, missing) } : {}),
    };
  }
  return missing.size > 0 ? { ok: false, missing: [...missing] } : { ok: true, server };
}
