import { createHash } from "node:crypto";
import type { AnyAgentTool } from "@repo/agents";
import { inheritedEnv } from "./safe-env";
import { type McpServerSpec, type ResolvedMcpServer, resolveServer } from "./config";
import { type McpClient, type McpTool, loadPiMcp } from "./pi-mcp";
import { ToolListCache } from "./tool-list-cache";
import type { CapabilityWithWrites } from "../capabilities/write-tools";

export const MCP_CAPABILITY = "mcp";

/** O que a capability conta da conexao: o servidor que subiu (com as tools) ou o que ficou de fora e por que. Vai ao log da execucao. */
export type McpUpdate =
  | { type: "capability.unavailable"; name: string; reason: string }
  | { type: "mcp.connected"; server: string; tools: number };
/** Cada servidor tem este tempo para conectar e listar as tools; passado, ele vira `capability.unavailable`. */
export const CONNECT_TIMEOUT_MS = 10_000;
/** Depois de fechar o stdin, o servidor tem este tempo para sair antes de a arvore de processos ser morta. */
export const CLOSE_TIMEOUT_MS = 5_000;

export interface McpCapabilityOptions {
  /** Os servidores do papel; so estes conectam. */
  servers: readonly McpServerSpec[];
  /** O ambiente que os `${VAR}` leem (o do worker) e de onde o processo stdio herda o minimo. */
  env: Readonly<Record<string, string | undefined>>;
  /** `capability.unavailable` e `mcp.connected`, que o worker grava no log da execucao. */
  onUpdate(update: McpUpdate): void;
  /** Cancelamento da execucao: a conexao em curso para e o que ja abriu fecha. */
  signal?: AbortSignal;
  /** Por servidor, as tools que o papel usa (o nome do servidor, antes do prefixo). Sem entrada, todas as tools do servidor. */
  allowTools?: Readonly<Record<string, readonly string[]>>;
  cache?: ToolListCache;
  connectTimeoutMs?: number;
  closeTimeoutMs?: number;
}

type Outcome = { spec: McpServerSpec; client: McpClient; tools: McpTool[] } | undefined;

class ConnectTimeoutError extends Error {
  constructor() {
    super("timeout");
    this.name = "ConnectTimeoutError";
  }
}

/** O motivo que vai ao worker: curto, sem quebra de linha e sem nenhum valor de variavel do ambiente. */
function safeReason(error: unknown, env: Readonly<Record<string, string | undefined>>): string {
  let text = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && value.length >= 6) text = text.split(value).join(`\${${name}}`);
  }
  return text.length > 200 ? `${text.slice(0, 200)}...` : text;
}

function stdioEnv(server: Extract<ResolvedMcpServer, { kind: "stdio" }>, env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return { ...inheritedEnv(env), ...server.env };
}

/**
 * A capability `mcp` (TDD 4.1): conecta, em paralelo e com 10 s cada, so os servidores do papel e entrega as tools deles ao
 * agente (`mcp__<servidor>__<tool>`, saida cortada em 20 KB). Servidor com variavel faltando ou fora do ar nao e erro: sai do
 * conjunto e o `onUpdate` avisa o log da execucao com `capability.unavailable`. O `dispose` fecha as conexoes e mata a arvore dos processos
 * stdio. Cancelar durante a conexao fecha o que ja abriu e lanca a razao do cancelamento.
 */
export async function createMcpCapability(options: McpCapabilityOptions): Promise<CapabilityWithWrites> {
  const mcp = await loadPiMcp();
  const cache = options.cache ?? new ToolListCache();
  const connectTimeoutMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
  const closeTimeoutMs = options.closeTimeoutMs ?? CLOSE_TIMEOUT_MS;
  const clients: McpClient[] = [];
  let disposed: Promise<void> | undefined;

  const dispose = (): Promise<void> => {
    disposed ??= Promise.allSettled(clients.map((client) => client.close())).then(() => undefined);
    return disposed;
  };

  const unavailable = (spec: McpServerSpec, reason: string): undefined => {
    options.onUpdate({ type: "capability.unavailable", name: `mcp:${spec.name}`, reason });
    return undefined;
  };

  const connect = async (spec: McpServerSpec): Promise<Outcome> => {
    const resolved = resolveServer(spec, options.env);
    if (!resolved.ok) return unavailable(spec, `missing_env: ${resolved.missing.join(", ")}`);
    const { server } = resolved;
    const key = createHash("sha256").update(JSON.stringify([spec.name, server])).digest("hex");

    const transport =
      server.kind === "http"
        ? new mcp.StreamableHttpTransport({ url: server.url, headers: server.headers, openGetStream: false })
        : new mcp.StdioTransport({
            command: server.command,
            args: server.args,
            cwd: server.cwd,
            env: stdioEnv(server, options.env),
            inheritEnv: false,
            stderr: "pipe",
            closeTimeoutMs,
          });
    const client = new mcp.McpClient({
      name: "braid-worker",
      version: "1.0.0",
      connectTimeoutMs,
      ...(spec.timeoutMs === undefined ? {} : { requestTimeoutMs: spec.timeoutMs }),
    });
    clients.push(client);

    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const work = (async () => {
      await client.connect(transport);
      const cached = cache.get(key);
      if (cached) return cached;
      const tools = await client.listTools({ signal: options.signal });
      cache.set(key, tools);
      return tools;
    })();
    work.catch(() => undefined);
    const stop = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new ConnectTimeoutError()), connectTimeoutMs);
      onAbort = () => reject(options.signal?.reason ?? new Error("The run was cancelled"));
      if (options.signal?.aborted) onAbort();
      else options.signal?.addEventListener("abort", onAbort, { once: true });
    });
    stop.catch(() => undefined);

    try {
      const tools = await Promise.race([work, stop]);
      return { spec, client, tools };
    } catch (error) {
      await client.close().catch(() => undefined);
      if (options.signal?.aborted) throw options.signal.reason ?? error;
      return unavailable(spec, error instanceof ConnectTimeoutError ? "timeout" : `connect_failed: ${safeReason(error, options.env)}`);
    } finally {
      clearTimeout(timer);
      if (onAbort) options.signal?.removeEventListener("abort", onAbort);
    }
  };

  const settled = await Promise.allSettled(options.servers.map(connect));
  const aborted = settled.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (aborted) {
    await dispose();
    throw aborted.reason;
  }
  // Dai em diante, qualquer erro (um `onUpdate` que lanca porque o socket fechou, um esquema que o pi recusa) deixaria os processos
  // stdio ja abertos sem dono: quem recebe a capability so a ganha inteira.
  try {
    const connected = settled.flatMap((result) => (result.status === "fulfilled" && result.value ? [result.value] : []));

    const taken = new Set<string>();
    const tools: AnyAgentTool[] = [];
    // Uma tool que o servidor nao declara so de leitura (nem o arquivo marca o servidor `readOnly`) pode escrever em outro sistema (P8): o laco nao a repete depois de uma queda
    // e o codemode nao a chama de dentro de um script. Na duvida e escrita, como as tools do `app`.
    const writeTools = new Set<string>();
    for (const { spec, client, tools: listed } of connected) {
      let count = 0;
      const allowed = options.allowTools?.[spec.name];
      for (const tool of listed) {
        if (allowed && !allowed.includes(tool.name)) continue;
        if (!mcp.isMcpInputSchemaDeclarable(tool.inputSchema)) continue;
        const unprefixed = !spec.prefixTools && !taken.has(tool.name);
        const name = unprefixed ? tool.name : mcp.createMcpToolName(spec.name, tool.name, (candidate) => taken.has(candidate));
        taken.add(name);
        count += 1;
        // O servidor marcado `readOnly` no arquivo vale como leitura, salvo a tool que declara `readOnlyHint: false`.
        const hint = (tool as { annotations?: { readOnlyHint?: boolean } }).annotations?.readOnlyHint;
        const readOnly = hint === true || (spec.readOnly && hint !== false);
        if (!readOnly) writeTools.add(name);
        tools.push({
          name,
          label: tool.title ?? tool.name,
          description: tool.description ?? tool.name,
          parameters: mcp.normalizeMcpInputSchema(tool.inputSchema as unknown as Record<string, unknown>),
          ...(readOnly ? {} : { replay: "never" as const }),
          execute: async (_toolCallId, params, signal) => {
            const result = await client.callTool(tool.name, (params ?? {}) as Record<string, unknown>, { signal });
            const limited = await mcp.limitMcpContent(await mcp.toMcpModelContent(spec.name, result));
            const content = limited.content.map((block) =>
              block.type === "text" && block.text.startsWith(TRUNCATED_PREFIX) ? { ...block, text: `${block.text}\n\n${ASK_FOR_LESS}` } : block,
            );
            if (result.isError === true) {
              throw new Error(content.map((block) => (block.type === "text" ? block.text : "")).join("\n") || `The tool ${tool.name} failed`);
            }
            return { content, details: undefined };
          },
        } as AnyAgentTool);
      }
      options.onUpdate({ type: "mcp.connected", server: spec.name, tools: count });
    }

    const instruction =
      connected.length === 0
        ? undefined
        : [
            "MCP servers connected for this run. Their tools are named mcp__<server>__<tool>:",
            ...connected.map(({ spec }) => `- ${spec.name}${spec.description ? `: ${spec.description}` : ""}`),
            "A result longer than 20 KB comes back cut in the middle: ask for less (a narrower query, fewer results, a smaller page) instead of repeating the same call.",
          ].join("\n");
    return { name: MCP_CAPABILITY, tools, ...(instruction ? { instruction } : {}), dispose, writeTools, writesTo: WRITES_TO };
  } catch (error) {
    await dispose();
    throw error;
  }
}

/** O que o codemode diz de uma tool de MCP externo que escreve: ver `CapabilityWithWrites.writesTo`. */
const WRITES_TO = "an external MCP server (it does not mark the tool read-only)";
const TRUNCATED_PREFIX = "Warning: truncated output";
const ASK_FOR_LESS = "[The result was cut in the middle to fit 20 KB. Ask for less: a narrower query, fewer results or a smaller page.]";
