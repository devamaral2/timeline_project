import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import { idempotencyKeyOf } from "./app";
import { WORKSPACE_CAPABILITY } from "./catalog";

/** A capability do prompt que carrega o `AGENTS.md` do repositorio do workspace: sem tools, depois das skills. */
export const REPOSITORY_INSTRUCTIONS_CAPABILITY = "repository-instructions";

const CONNECT_TIMEOUT_MS = 10_000;
/** Quanto uma chamada espera o box voltar antes de virar erro de ferramenta (ADR 0050): o box cai, a execucao segue. */
const RETRY_MS = 30_000;
/** O cancelamento e a liberacao nao seguram o fim da execucao por muito tempo com o box fora do ar. */
const CONTROL_RETRY_MS = 3_000;
/** O `bash` do box vai ate 3600 s; o cliente espera isso mais uma folga, senao o cliente desiste e o box segue rodando. */
const MAX_BASH_SECONDS = 3600;
const DEFAULT_BASH_SECONDS = 120;
const BASH_MARGIN_MS = 60_000;
const OTHER_TOOLS_TIMEOUT_MS = 5 * 60_000;
const FIRST_DELAY_MS = 200;
const MAX_DELAY_MS = 2_000;

type Json = Record<string, unknown>;

export interface OpenBoxOptions {
  /** O endereco do box (`AGENT_BOX_URL`), sem o caminho: o MCP e `/mcp`, e as rotas de controle `/v1/...`. */
  url: string;
  /** O token da execucao que o worker assina (`run-token.ts`, papel `coder`, com o projeto): o box so aceita esse. */
  token: string;
  runId: string;
  /** Prazo para conectar e listar as tools ao abrir a execucao. */
  connectTimeoutMs?: number;
  /** Quanto uma chamada espera o box voltar quando ele nao responde (conexao recusada, caida ou 5xx). Padrao: 30 s. */
  retryMs?: number;
}

/** O que a execucao tem do box: as tools, o `AGENTS.md` do repositorio e os dois pedidos de controle. */
export interface BoxSession {
  /** A capability `workspace`: as tools do box como o `tools/list` as da, com a instrucao do `initialize`. */
  readonly workspace: AgentCapability;
  /** O `AGENTS.md` (ou `CLAUDE.md`) do repositorio no workspace do projeto, quando ha. */
  readonly repository?: AgentCapability;
  /** `POST /v1/runs/self/cancel`: o dono cancelou, o box mata o comando no ar e larga a posse. Nunca lanca. */
  cancel(): Promise<void>;
  /** `POST /v1/runs/self/release`: a execucao acabou, o box larga a posse do workspace. Nunca lanca. */
  release(): Promise<void>;
}

/** O box nao respondeu: a chamada pode ter rodado ou nao. E o que o modelo le. */
export const BOX_UNREACHABLE_MESSAGE = "O box não respondeu; a chamada pode ter rodado ou não: confira o estado antes de repetir.";

const sleep = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/** O fetch do Node corta a resposta que demora mais de 5 min sem um byte: com o box vivo e o comando rodando, isso nao e queda. */
function isHeadersTimeout(error: unknown): boolean {
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT";
}

/**
 * Uma queda que vale esperar o box voltar: conexao recusada, caida no meio, resposta 5xx. O que o box responde de verdade (um
 * 4xx, um erro do protocolo) nao melhora tentando de novo.
 */
function isOutage(error: unknown): boolean {
  if (error instanceof StreamableHTTPError) return typeof error.code === "number" && error.code >= 500;
  if (error instanceof McpError) return error.code === ErrorCode.ConnectionClosed;
  return error instanceof Error;
}

/**
 * Repete `attempt` enquanto o box estiver fora do ar, por no maximo `retryMs` desde a primeira queda. O cancelamento da execucao
 * nao e queda: sobe na hora com a razao dele (um desligamento do worker nao pode esperar o box). A espera de um box que acabou
 * de atender (o fetch cortou uma resposta lenta) nao conta contra o prazo: a repeticao com a mesma chave se liga ao comando.
 */
async function withOutageRetry<T>(attempt: () => Promise<T>, options: { retryMs: number; signal?: AbortSignal }): Promise<T> {
  let deadline: number | undefined;
  let delay = FIRST_DELAY_MS;
  let last: unknown;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason ?? error;
      if (isHeadersTimeout(error)) continue;
      if (!isOutage(error)) throw error;
      last = error;
      deadline ??= Date.now() + options.retryMs;
      if (Date.now() + delay > deadline) {
        throw new Error(`${BOX_UNREACHABLE_MESSAGE} (${last instanceof Error ? last.message : String(last)})`, { cause: last });
      }
      await sleep(delay, options.signal);
      delay = Math.min(delay * 2, MAX_DELAY_MS);
    }
  }
}

/** O endereco de um caminho do box a partir do `AGENT_BOX_URL`, que nao leva caminho. */
const boxUrl = (base: string, path: string): URL => new URL(path, base.endsWith("/") ? base : `${base}/`);

/** Um cliente MCP novo para uma chamada: a chave de idempotencia e um cabecalho da requisicao, e muda a cada chamada de ferramenta. */
async function withClient<T>(options: OpenBoxOptions, key: string | undefined, use: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: "braid-worker", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(boxUrl(options.url, "mcp"), {
    requestInit: { headers: { authorization: `Bearer ${options.token}`, ...(key ? { "idempotency-key": key } : {}) } },
  });
  try {
    await client.connect(transport, { timeout: options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS });
    return await use(client);
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** O prazo do cliente para uma chamada: o do `bash` mais uma folga (o box mata o comando no prazo dele), um valor fixo para o resto. */
function callTimeoutMs(tool: string, params: unknown): number {
  if (tool !== "bash") return OTHER_TOOLS_TIMEOUT_MS;
  const asked = (params as { timeout?: unknown } | null)?.timeout;
  const seconds = typeof asked === "number" && Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_BASH_SECONDS) : DEFAULT_BASH_SECONDS;
  return seconds * 1000 + BASH_MARGIN_MS;
}

type Block = { type: string; text?: string; data?: string; mimeType?: string };

/** O texto e as imagens do resultado, como o pi os entende; qualquer outro bloco (recurso, audio) o box nao devolve. */
function contentOf(blocks: unknown): ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] {
  const content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] = [];
  for (const block of Array.isArray(blocks) ? (blocks as Block[]) : []) {
    if (block.type === "text" && typeof block.text === "string") content.push({ type: "text", text: block.text });
    else if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string") {
      content.push({ type: "image", data: block.data, mimeType: block.mimeType });
    }
  }
  return content;
}

async function control(options: OpenBoxOptions, path: string): Promise<void> {
  const retryMs = Math.min(options.retryMs ?? RETRY_MS, CONTROL_RETRY_MS);
  try {
    await withOutageRetry(
      async () => {
        const response = await fetch(boxUrl(options.url, path), {
          method: "POST",
          headers: { authorization: `Bearer ${options.token}` },
          signal: AbortSignal.timeout(options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS),
        });
        if (response.status >= 500) throw new StreamableHTTPError(response.status, `box answered ${response.status}`);
      },
      { retryMs },
    );
  } catch {
    // Sem resposta o box deixa a posse vencer sozinha (`AGENT_BOX_IDLE_MS`) e o comando acaba no prazo dele: nada mais a fazer.
  }
}

/** O `AGENTS.md` do repositorio; sem ele, sem a rota ou com o box lento, a execucao segue sem as instrucoes. */
async function repositoryInstructions(options: OpenBoxOptions): Promise<AgentCapability | undefined> {
  try {
    const response = await fetch(boxUrl(options.url, "v1/workspace/instructions"), {
      headers: { authorization: `Bearer ${options.token}` },
      signal: AbortSignal.timeout(options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS),
    });
    if (response.status !== 200) return undefined;
    const { text } = (await response.json()) as { text?: unknown };
    return typeof text === "string" && text.trim() !== "" ? { name: REPOSITORY_INSTRUCTIONS_CAPABILITY, instruction: text } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Abre o box para uma execucao do `coder` (ADR 0050, opcao B): lista as tools dele e faz delas a capability `workspace`. Cada
 * chamada abre a propria conexao HTTP e leva `idempotency-key: <runId>:<toolCallId>` com o token da execucao: a retomada depois de
 * uma queda do worker repete a chamada com a mesma chave e o box devolve o resultado da primeira, ou espera ela acabar, em vez de
 * rodar de novo (por isso as tools nao tem `replay: "never"`). A trava de comando destrutivo e do box, tambem para o `bash` de um
 * script do codemode. O box fora do ar ao abrir e erro: quem chama roda o papel sem workspace.
 */
export async function openBox(options: OpenBoxOptions): Promise<BoxSession> {
  const retryMs = options.retryMs ?? RETRY_MS;
  const { tools: listed, instructions } = await withClient(options, undefined, async (client) => ({
    tools: (await client.listTools(undefined, { timeout: options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS })).tools,
    instructions: client.getInstructions(),
  }));

  const tools: AnyAgentTool[] = listed.map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description ?? tool.name,
    parameters: tool.inputSchema as AnyAgentTool["parameters"],
    execute: async (toolCallId, params, signal) => {
      const key = idempotencyKeyOf(options.runId, toolCallId);
      const result = await withOutageRetry(
        () =>
          withClient(options, key, (client) =>
            client.callTool({ name: tool.name, arguments: (params ?? {}) as Json }, undefined, { signal, timeout: callTimeoutMs(tool.name, params) }),
          ),
        { retryMs, signal },
      ).catch((error: unknown) => {
        if (signal?.aborted) throw signal.reason ?? error;
        // Uma resposta do protocolo (o prazo do cliente, um erro do box) vai ao modelo como erro desta ferramenta, sem repetir.
        if (error instanceof Error && error.message.startsWith(BOX_UNREACHABLE_MESSAGE)) throw error;
        throw new Error(error instanceof McpError && error.code === ErrorCode.RequestTimeout ? BOX_UNREACHABLE_MESSAGE : error instanceof Error ? error.message : String(error), { cause: error });
      });
      const content = contentOf(result.content);
      if (result.isError) throw new Error(content.map((block) => (block.type === "text" ? block.text : "")).join("\n") || `The tool ${tool.name} failed`);
      return { content, details: null };
    },
  }));

  return {
    workspace: { name: WORKSPACE_CAPABILITY, tools, ...(instructions ? { instruction: instructions } : {}) },
    repository: await repositoryInstructions(options),
    cancel: () => control(options, "v1/runs/self/cancel"),
    release: () => control(options, "v1/runs/self/release"),
  };
}
