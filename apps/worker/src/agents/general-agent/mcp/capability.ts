import { maskSecrets } from "@repo/sanitizer";
import { createHash } from "node:crypto";
import type { AnyAgentTool, MarksOutsideAfter } from "@repo/agents";
import type { SecretMask } from "@repo/runtime";
import { type AskForApproval, isWriteRequest } from "../../external-writes/approval";
import { catalogOf } from "../../external-writes/catalogs";
import { createWriteGate, type ExternalWriteEntry } from "../../external-writes/gate";
import { isClearRefusal, toolError } from "../../external-writes/outcome";
import { NO_PERMISSIONS, type WritePermissions } from "../../external-writes/rule";
import { type RunKeys, VaultKeyRefusedError } from "../../run-keys/run-keys";
import { type McpServerSpec, resolveServer } from "./config";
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

/** O que a capability usa da porta das chaves da execucao (`run-keys/`). */
export type McpKeys = Pick<RunKeys, "get" | "refused" | "mask">;

/**
 * A regra das escritas (ADR 0095). Ela vale sempre para o servidor com `vaultKey`, com ou sem isto: sem permissoes toda escrita
 * fica retida, e sem o endereco da API o que depende de consultar o GitHub tambem.
 */
export interface McpWriteOptions {
  /** As permissoes de quem e dona da execucao. */
  permissions?: WritePermissions;
  githubApiUrl?: string;
  /** A atualizacao `external.write`, que o worker grava no log da execucao. */
  onWrite?(entry: ExternalWriteEntry): Promise<void>;
  /** Com ela, a escrita que pergunta vira pedido (so o turno de uma conversa a tem). */
  ask?: AskForApproval;
}

export interface McpCapabilityOptions {
  /** Os servidores do papel; so estes conectam. */
  servers: readonly McpServerSpec[];
  /** As chaves de quem e dona da execucao, para o servidor com `vaultKey`. Sem a porta, nenhum deles esta ligado. */
  keys?: McpKeys;
  /**
   * A chave recusada ate conectar so tira o servidor do conjunto (`capability.unavailable`, motivo `key_refused`), em vez de
   * derrubar a execucao: e a execucao sem conversa, que pode nao precisar dele. No meio de uma chamada a recusa ainda derruba.
   */
  tolerateRefusedKey?: boolean;
  writes?: McpWriteOptions;
  /** `capability.unavailable` e `mcp.connected`, que o worker grava no log da execucao. */
  onUpdate(update: McpUpdate): void;
  /** Cancelamento da execucao: a conexao em curso para e o que ja abriu fecha. */
  signal?: AbortSignal;
  /** Por servidor, as tools que o papel usa (o nome do servidor, antes do prefixo). Sem entrada, todas as tools do servidor. */
  allowTools?: Readonly<Record<string, readonly string[]>>;
  cache?: ToolListCache;
  connectTimeoutMs?: number;
}

type Outcome = { spec: McpServerSpec; client: McpClient; tools: McpTool[]; userKey: string | undefined } | undefined;

class ConnectTimeoutError extends Error {
  constructor() {
    super("timeout");
    this.name = "ConnectTimeoutError";
  }
}

/** O motivo que vai ao log: curto, sem quebra de linha e sem a chave (o corpo de um erro pode repeti-la). */
function safeReason(error: unknown, mask: SecretMask | undefined): string {
  const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
  const text = maskSecrets(mask ? mask.text(message) : message);
  return text.length > 200 ? `${text.slice(0, 200)}...` : text;
}

/** Um redirecionamento levaria o cabecalho com a chave a outro endereco (o `fetch` so tira o `Authorization`). */
export const withoutRedirects: typeof fetch = (input, init) => fetch(input, { ...init, redirect: "error" });

/**
 * A capability `mcp` (TDD 4.1): conecta, em paralelo e com 10 s cada, so os servidores do papel e entrega as tools deles ao
 * agente (`mcp__<servidor>__<tool>`, saida cortada em 20 KB). So ha servidores por HTTP: o worker nao inicia processo (#486).
 *
 * O servidor com `vaultKey` usa a chave de quem e dona da execucao, num cabecalho. Sem chave ele nao esta ligado; fora do ar ele
 * tambem nao e erro: sai do conjunto e o `onUpdate` avisa o log da execucao com `capability.unavailable`. So o HTTP 401 recusa a
 * chave, e ai a execucao falha com o aviso do Vault, como a chave ja recusada. O `dispose` fecha as conexoes. Cancelar durante a
 * conexao fecha o que ja abriu e lanca a razao do cancelamento.
 *
 * Nenhuma tool que escreve com uma chave do vault sai daqui sem a trava da regra (`external-writes/`, ADR 0095), em volta do
 * `execute`; a que o catalogo marca como `never` nem sai.
 */
export async function createMcpCapability(options: McpCapabilityOptions): Promise<CapabilityWithWrites> {
  const mcp = await loadPiMcp();
  const cache = options.cache ?? new ToolListCache();
  const connectTimeoutMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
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

  /** O erro a lancar quando o servico recusou a chave (401); nada em qualquer outra falha. */
  const refusalOf = async (spec: McpServerSpec, error: unknown, tolerance?: { tolerateRefusal: boolean }) =>
    spec.vaultKey && error instanceof mcp.McpHttpError && error.status === 401 ? await options.keys?.refused(spec.vaultKey, tolerance) : undefined;
  const connecting = options.tolerateRefusedKey ? { tolerateRefusal: true } : undefined;

  const connect = async (spec: McpServerSpec): Promise<Outcome> => {
    // A chave e pedida so aqui. A que nao abre lanca, e a ja recusada tambem, a menos que se tolere: a execucao falha em vez
    // de seguir com outra.
    let userKey: string | undefined;
    try {
      userKey = spec.vaultKey ? await options.keys?.get(spec.vaultKey, connecting) : undefined;
    } catch (error) {
      if (connecting && error instanceof VaultKeyRefusedError) return unavailable(spec, "key_refused");
      throw error;
    }
    if (spec.vaultKey && !userKey) return unavailable(spec, "not_connected");
    const resolved = resolveServer(spec, userKey);
    if (!resolved.ok) return unavailable(spec, "not_configured");
    const { server } = resolved;
    // Com os cabecalhos na chave, a lista de uma pessoa nunca serve a outra credencial.
    const cacheKey = createHash("sha256").update(JSON.stringify([spec.name, server])).digest("hex");

    const transport = new mcp.StreamableHttpTransport({
      url: server.url,
      headers: server.headers,
      openGetStream: false,
      ...(spec.vaultKey ? { fetch: withoutRedirects } : {}),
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
      const cached = cache.get(cacheKey);
      if (cached) return cached;
      const tools = await client.listTools({ signal: options.signal });
      cache.set(cacheKey, tools);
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
      return { spec, client, tools, userKey };
    } catch (error) {
      await client.close().catch(() => undefined);
      if (options.signal?.aborted) throw options.signal.reason ?? error;
      const refused = await refusalOf(spec, error, connecting);
      if (refused) {
        if (connecting) return unavailable(spec, "key_refused");
        throw refused;
      }
      return unavailable(spec, error instanceof ConnectTimeoutError ? "timeout" : `connect_failed: ${safeReason(error, options.keys?.mask)}`);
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
  // Dai em diante, qualquer erro (um `onUpdate` que lanca porque o socket fechou, um esquema que o pi recusa) deixaria as conexoes
  // ja abertas sem dono: quem recebe a capability so a ganha inteira.
  try {
    const connected = settled.flatMap((result) => (result.status === "fulfilled" && result.value ? [result.value] : []));

    const taken = new Set<string>();
    const tools: AnyAgentTool[] = [];
    // Uma tool que o servidor nao declara so de leitura (nem o arquivo marca o servidor `readOnly`) pode escrever em outro sistema (P8): o laco nao a repete depois de uma queda
    // e o codemode nao a chama de dentro de um script. Na duvida e escrita, como as tools do `app`.
    const writeTools = new Set<string>();
    for (const { spec, client, tools: listed, userKey } of connected) {
      let count = 0;
      const service = spec.vaultKey;
      const catalog = service
        ? catalogOf(service, {
            githubApiUrl: options.writes?.githubApiUrl,
            token: userKey,
            refused: async () => options.keys?.refused(service),
            signal: options.signal,
          })
        : undefined;
      const gate = service
        ? createWriteGate({
            service,
            catalog,
            permissions: options.writes?.permissions ?? NO_PERMISSIONS,
            record: async (entry) => options.writes?.onWrite?.(entry),
            clearRefusal: (error) => isClearRefusal(error, mcp),
            ...(options.writes?.ask ? { ask: options.writes.ask } : {}),
          })
        : undefined;
      const allowed = options.allowTools?.[spec.name];
      for (const tool of listed) {
        if (allowed && !allowed.includes(tool.name)) continue;
        if (!mcp.isMcpInputSchemaDeclarable(tool.inputSchema)) continue;
        const kind = catalog?.kindOf(tool.name);
        if (kind === "never") continue;
        const unprefixed = !spec.prefixTools && !taken.has(tool.name);
        const name = unprefixed ? tool.name : mcp.createMcpToolName(spec.name, tool.name, (candidate) => taken.has(candidate));
        taken.add(name);
        count += 1;
        // O servidor marcado `readOnly` no arquivo vale como leitura, salvo a tool que declara `readOnlyHint: false`. Com a chave
        // da pessoa so vale o que ele anota: a tool sem anotacao passaria sem regra nem registro (ADR 0095).
        const hint = (tool as { annotations?: { readOnlyHint?: boolean } }).annotations?.readOnlyHint;
        const declaredRead = hint === true || (spec.readOnly && !service && hint !== false);
        // Para as tools do catalogo ele vale mais que o servidor: a escrita dele e escrita, anotada como for.
        const readOnly = kind !== "write" && declaredRead;
        if (!readOnly) writeTools.add(name);
        const ruled = kind === "write" || (kind === undefined && !declaredRead) ? gate : undefined;
        tools.push({
          name,
          label: tool.title ?? tool.name,
          description: tool.description ?? tool.name,
          parameters: mcp.normalizeMcpInputSchema(tool.inputSchema as unknown as Record<string, unknown>),
          ...(readOnly ? {} : { replay: "never" as const }),
          // Sob a regra, a escrita nao le nada antes de responder: o pedido precisa saber o que a execucao leu ate ela.
          ...(ruled ? ({ marksOutsideAfter: (result) => !isWriteRequest(result) } satisfies MarksOutsideAfter) : {}),
          execute: async (toolCallId, params, signal) => {
            // Um objeto so: a regra decide sobre os parametros que vao na chamada.
            const args = (params ?? {}) as Record<string, unknown>;
            const send = async () => {
              const result = await client.callTool(tool.name, args, { signal }).catch(async (error: unknown) => {
                throw (await refusalOf(spec, error)) ?? error;
              });
              const limited = await mcp.limitMcpContent(await mcp.toMcpModelContent(spec.name, result));
              const content = limited.content.map((block) =>
                block.type === "text" && block.text.startsWith(TRUNCATED_PREFIX) ? { ...block, text: `${block.text}\n\n${ASK_FOR_LESS}` } : block,
              );
              if (result.isError === true) {
                throw toolError(content.map((block) => (block.type === "text" ? block.text : "")).join("\n") || `The tool ${tool.name} failed`);
              }
              return { content, details: undefined };
            };
            return ruled ? ruled({ toolCallId, tool: tool.name, args }, send) : send();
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
    return { name: MCP_CAPABILITY, external: true, tools, ...(instruction ? { instruction } : {}), dispose, writeTools, writesTo: WRITES_TO };
  } catch (error) {
    await dispose();
    throw error;
  }
}

/** O que o codemode diz de uma tool de MCP externo que escreve: ver `CapabilityWithWrites.writesTo`. */
const WRITES_TO = "an external MCP server (it does not mark the tool read-only)";
const TRUNCATED_PREFIX = "Warning: truncated output";
const ASK_FOR_LESS = "[The result was cut in the middle to fit 20 KB. Ask for less: a narrower query, fewer results or a smaller page.]";
