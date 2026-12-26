import { readFileSync } from "node:fs";
import { VAULT_KEY_NAMES, type VaultKeyName } from "@repo/contracts/vault";
import type { McpServerConfig, PiMcp } from "./pi-mcp";

/**
 * Um servidor de `config/mcp.json`, validado. So ha servidores remotos, por HTTP: o worker nao inicia programa de terceiro (spec #434,
 * ticket 486).
 */
export interface McpServerSpec {
  name: string;
  url: string;
  /** Os cabecalhos como no arquivo, com o `${VAULT_KEY}` ainda por trocar. */
  headers?: Readonly<Record<string, string>>;
  /** O servico do vault cuja chave, a da pessoa dona da execucao, vai no lugar do `${VAULT_KEY}`. Sem ela o servidor fica fora. */
  vaultKey?: VaultKeyName;
  /** A primeira linha dele no prompt do sistema. */
  description: string;
  /** `false`: as tools entram com o nome que o servidor deu (servidores cujas tools sao do dominio); senao, `mcp__<servidor>__<tool>`. */
  prefixTools: boolean;
  /**
   * `readOnly: true` no arquivo: o servidor so le, entao toda tool dele conta como de leitura (replay e codemode), a menos que a
   * propria tool declare `readOnlyHint: false`. Sem a marca, vale o `readOnlyHint: true` de cada tool (P8), e tambem quando o
   * servidor usa a chave da pessoa (`vaultKey`, ADR 0095).
   */
  readOnly: boolean;
  /** O limite de cada chamada de tool; sem valor, o padrao do cliente. */
  timeoutMs?: number;
}

export interface ResolvedMcpServer {
  url: string;
  headers?: Record<string, string>;
}

export type ResolvedServerResult = { ok: true; server: ResolvedMcpServer } | { ok: false };

type Validate = PiMcp["validateMcpServerConfig"];

/** O unico lugar do arquivo que e trocado, e so nos cabecalhos. Nada do ambiente do processo entra aqui. */
const KEY_PLACEHOLDER = "${VAULT_KEY}";

/** Le o arquivo `mcpServers`, no formato do `~/.pi/agent/mcp.json`. Uma entrada invalida derruba a leitura, sem repetir os valores. */
export function parseMcpConfig(json: unknown, validate: Validate): Map<string, McpServerSpec> {
  const servers = (json as { mcpServers?: Record<string, unknown> } | null)?.mcpServers;
  if (!servers || typeof servers !== "object") throw new Error('The MCP configuration needs a "mcpServers" object');
  const specs = new Map<string, McpServerSpec>();
  for (const [name, raw] of Object.entries(servers)) {
    const invalid = (error: string) => new Error(`MCP server "${name}": ${error}`);
    const result = validate(name, withCheckableUrl(raw));
    if (result.kind === "invalid") throw invalid(result.error);
    if (result.kind !== "http") throw invalid("only remote HTTP servers are allowed: the worker starts no process");
    const entry = raw as McpServerConfig & Record<string, unknown>;
    if (entry.enabled === false) continue;
    const { url, headers, vaultKey } = entry as { url: string; headers?: Record<string, string>; vaultKey?: unknown };
    if (hasUserInfo(url)) throw invalid("the address cannot carry a user or a password: a credential goes in a header");
    if (vaultKey !== undefined) {
      if (!VAULT_KEY_NAMES.includes(vaultKey as VaultKeyName)) throw invalid('"vaultKey" is not a service of the vault');
      if (url.includes("${")) throw invalid('a server with "vaultKey" needs a fixed address');
      if (!Object.values(headers ?? {}).some((value) => value.includes(KEY_PLACEHOLDER))) {
        throw invalid(`a server with "vaultKey" sends it in a header, as ${KEY_PLACEHOLDER}`);
      }
    }
    const timeout = typeof entry.timeout === "number" ? entry.timeout : undefined;
    specs.set(name, {
      name,
      url,
      ...(headers ? { headers } : {}),
      ...(vaultKey === undefined ? {} : { vaultKey: vaultKey as VaultKeyName }),
      description: typeof entry.description === "string" ? entry.description : "",
      prefixTools: entry.prefixTools !== false,
      readOnly: entry.readOnly === true,
      ...(timeout === undefined ? {} : { timeoutMs: timeout * 1000 }),
    });
  }
  return specs;
}

function hasUserInfo(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return url.username !== "" || url.password !== "";
}

/** O validador do pi exige uma URL http(s); uma URL que e so `${VAR}` nao e uma, entao ele a confere com uma de mentira. */
function withCheckableUrl(raw: unknown): unknown {
  const entry = raw as { url?: unknown } | null;
  if (typeof entry?.url === "string" && entry.url.startsWith("${")) return { ...entry, url: "https://placeholder.invalid/mcp" };
  return raw;
}

export function readMcpConfigFile(file: string, validate: Validate): Map<string, McpServerSpec> {
  return parseMcpConfig(JSON.parse(readFileSync(file, "utf8")), validate);
}

/**
 * O servidor pronto para conectar, com a chave no lugar do `${VAULT_KEY}`. Sem a chave que ele pede, ou com qualquer outra variavel
 * no endereco ou num cabecalho (nada le o ambiente), nao resolve.
 */
export function resolveServer(spec: McpServerSpec, key?: string): ResolvedServerResult {
  if (spec.vaultKey !== undefined && !key) return { ok: false };
  const headers = Object.entries(spec.headers ?? {});
  const unresolved = (value: string) => (spec.vaultKey === undefined ? value : value.split(KEY_PLACEHOLDER).join("")).includes("${");
  if (spec.url.includes("${") || headers.some(([, value]) => unresolved(value))) return { ok: false };
  const filled = headers.map(([name, value]) => [name, spec.vaultKey === undefined ? value : value.split(KEY_PLACEHOLDER).join(key)]);
  return { ok: true, server: { url: spec.url, ...(spec.headers ? { headers: Object.fromEntries(filled) as Record<string, string> } : {}) } };
}
