import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import { usesComputerScreen } from "@repo/contracts/computer-screen";
import { BoxNoticeError, isBoxNotice } from "./box-notice";
import { WORKSPACE_CAPABILITY } from "./catalog";
import { callMcpTool, failIfError, idempotencyKeyOf, isFetchOverrun, isNetworkError, type McpHttpTarget, type McpToolResult, withMcpClient } from "./mcp-http";
import { createScreenWait, type ScreenWait } from "./screen-wait";

/** A capability do prompt que carrega o `AGENTS.md` dos repositorios do workspace: sem tools, depois das skills. */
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

/** O que so os testes ajustam: com eles os prazos do cliente e os timeouts do undici ficam curtos, sem esperar 5 min. */
export interface BoxTuning {
  /** Quanto uma chamada espera o box voltar quando ele nao responde (conexao recusada, caida ou 5xx). Padrao: 30 s. */
  retryMs?: number;
  /** Prazo para conectar e listar as tools ao abrir a execucao. */
  connectTimeoutMs?: number;
  /** O prazo de UMA requisicao ao box (o `RequestTimeout` do cliente), no lugar do que resta do prazo da propria tool. */
  requestTimeoutMs?: number;
  /** O prazo da propria tool (o `timeout` do `bash` mais a folga), no lugar do calculado. */
  toolTimeoutMs?: number;
  /** O `fetch` do transporte: por ele os testes reduzem o `headersTimeout` e o `bodyTimeout` do undici. */
  fetch?: typeof fetch;
  /** De quanto em quanto tempo perguntar se uma chamada da tela espera a pessoa. Padrao: 1 s. */
  screenPollMs?: number;
}

export interface OpenBoxOptions extends BoxTuning {
  /** O endereco do box do usuario (o diretorio de boxes o da, ADR 0057), sem o caminho: o MCP e `/mcp`, e as rotas de controle `/v1/...`. */
  url: string;
  /**
   * O token da execucao (papel `coder`, com o projeto), lido a cada requisicao: o do auth se renova enquanto a execucao vive
   * (ADR 0061). Quando ele nao sai, o cancelamento e a liberacao usam o ultimo que saiu.
   */
  token: () => Promise<string>;
  runId: string;
  /** Uma ferramenta da tela passou a esperar a pessoa devolver o controle (`true`), ou voltou a andar (`false`). */
  onScreenWait?: (waiting: boolean) => Promise<void>;
}

/** O que o box diz das instrucoes dos repositorios do workspace (`GET /v1/workspace/instructions`). */
export interface RepositoryInstructions {
  /** O texto para o prompt: cada arquivo sob um titulo `## <caminho>`. */
  text: string;
  /** Os arquivos que o texto traz, e os que ele so nomeia, para o agente ler. */
  files: string[];
  listed: string[];
  /** O pedaco de `text` de cada um de `files`, na mesma ordem. */
  sections: string[];
}

/** De onde vem o `AGENTS.md` (ou `CLAUDE.md`) dos repositorios do workspace do projeto (`../repository-instructions`). */
export interface RepositoryReader {
  /** O que havia ao abrir o box. */
  readonly repository?: RepositoryInstructions;
  /** Quantos comandos de terminal a execucao ja rodou: um deles pode ter clonado um repositorio. */
  commandsRun(): number;
  /** O que ha agora, sem os arquivos de `known`. Nunca lanca, a nao ser pelo cancelamento. */
  readRepository(known: readonly string[], signal?: AbortSignal): Promise<RepositoryInstructions | "none" | "unavailable">;
}

/** O que a execucao tem do box: as tools, as instrucoes dos repositorios e os dois pedidos de controle. */
export interface BoxSession extends RepositoryReader {
  /** A capability `workspace`: as tools do box como o `tools/list` as da, com a instrucao do `initialize`. */
  readonly workspace: AgentCapability;
  /** Se uma chamada da tela espera a pessoa: quem tem prazo proprio (o codemode) o para enquanto isso. */
  readonly screenWait: ScreenWait;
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

/**
 * O box caiu, e vale esperar ele voltar: erro de rede (conexao recusada ou derrubada, `fetch failed`, `ECONN*`, `UND_ERR_SOCKET`) e
 * resposta 5xx. O que o box responde de verdade (um 4xx, um erro do protocolo, um prazo estourado) nao e queda: vai ao modelo como
 * erro da ferramenta, sem repetir.
 */
export function isOutage(error: unknown): boolean {
  if (error instanceof StreamableHTTPError) return typeof error.code === "number" && error.code >= 500;
  return isNetworkError(error);
}

/**
 * O prazo de UMA requisicao estourou: o do cliente (`RequestTimeout` do SDK) ou o do `fetch` do Node (`headersTimeout` e
 * `bodyTimeout` do undici, ~300 s). Com o box vivo isso nao e queda: o comando segue rodando nele.
 */
export function isRequestOverrun(error: unknown): boolean {
  return (error instanceof McpError && error.code === ErrorCode.RequestTimeout) || isFetchOverrun(error);
}

/**
 * Repete `attempt` enquanto o box estiver fora do ar, por no maximo `retryMs` desde a primeira queda. O cancelamento da execucao
 * nao e queda: sobe na hora com a razao dele (um desligamento do worker nao pode esperar o box). Um prazo de requisicao estourado
 * com o box vivo (`reattach` diz que sim) repete depois de uma pausa curta e nao conta contra o prazo: a repeticao com a mesma chave
 * se liga ao comando que segue rodando. A pausa evita um laco de requisicoes quando algo no caminho as corta na hora. Com o box sem
 * responder, o prazo estourado conta como queda.
 */
export async function withOutageRetry<T>(
  attempt: () => Promise<T>,
  options: { retryMs: number; signal?: AbortSignal; reattach?: (error: unknown) => Promise<boolean> },
): Promise<T> {
  let deadline: number | undefined;
  let delay = FIRST_DELAY_MS;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason ?? error;
      if (isRequestOverrun(error) && (await options.reattach?.(error))) {
        await sleep(FIRST_DELAY_MS, options.signal);
        continue;
      }
      if (!isOutage(error) && !isRequestOverrun(error)) throw error;
      deadline ??= Date.now() + options.retryMs;
      if (Date.now() + delay > deadline) {
        throw new Error(`${BOX_UNREACHABLE_MESSAGE} (${error instanceof Error ? error.message : String(error)})`, { cause: error });
      }
      await sleep(delay, options.signal);
      delay = Math.min(delay * 2, MAX_DELAY_MS);
    }
  }
}

/** O endereco de um caminho do box a partir do endereco dele, que nao leva caminho. */
const boxUrl = (base: string, path: string): URL => new URL(path, base.endsWith("/") ? base : `${base}/`);

/** Para onde vai a chamada MCP: o endpoint do box, o token da execucao e o `fetch` do transporte. */
const targetOf = async (options: OpenBoxOptions): Promise<McpHttpTarget> => ({
  url: boxUrl(options.url, "mcp"),
  token: await options.token(),
  ...(options.fetch ? { fetch: options.fetch } : {}),
});

/** O prazo da propria tool: o do `bash` mais uma folga (o box mata o comando no prazo dele), um valor fixo para o resto. */
function callTimeoutMs(tool: string, params: unknown): number {
  if (tool !== "bash") return OTHER_TOOLS_TIMEOUT_MS;
  const asked = (params as { timeout?: unknown } | null)?.timeout;
  const seconds = typeof asked === "number" && Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_BASH_SECONDS) : DEFAULT_BASH_SECONDS;
  return seconds * 1000 + BASH_MARGIN_MS;
}

/** O box responde `GET /health`? Quem pergunta e o cliente que perdeu a requisicao, para saber se o comando ainda esta la. */
async function boxAnswersHealth(options: OpenBoxOptions, signal: AbortSignal | undefined): Promise<boolean> {
  const limit = AbortSignal.timeout(options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
  try {
    return (await fetch(boxUrl(options.url, "health"), { signal: signal ? AbortSignal.any([signal, limit]) : limit })).ok;
  } catch {
    return false;
  }
}

/**
 * Uma chamada de tool do box, com o prazo da propria tool (`toolMs`) e a mesma `idempotency-key` em toda tentativa. O prazo de uma
 * requisicao (o do cliente, o do undici) estourar com o box respondendo `/health` e re-anexar, sem contar nos 30 s de queda: o
 * box segura a chamada em curso pelo diario e responde com o resultado dela. So o prazo da propria tool desiste.
 */
async function callBox(
  options: OpenBoxOptions,
  tool: string,
  params: unknown,
  key: string,
  signal: AbortSignal | undefined,
  screen: ScreenWait,
): Promise<McpToolResult> {
  const toolMs = options.toolTimeoutMs ?? callTimeoutMs(tool, params);
  const endsAt = Date.now() + toolMs;
  // A espera pela pessoa nao conta no prazo da ferramenta da tela. Arquivos e comandos nao esperam: o prazo deles nao muda.
  const waitedBefore = screen.waitedMs();
  const waited = () => (usesComputerScreen(tool) ? screen.waitedMs() - waitedBefore : 0);
  const result = await withOutageRetry(
    async () => {
      const remaining = endsAt + waited() - Date.now();
      if (remaining <= 0) {
        const what = tool === "bash" ? "O comando" : `A chamada de ${tool}`;
        throw new Error(`${what} passou do prazo (${Math.round(toolMs / 1000)} s) sem resposta do box: confira o estado antes de repetir.`);
      }
      return callMcpTool(await targetOf(options), {
        name: tool,
        arguments: (params ?? {}) as Json,
        key,
        signal,
        timeoutMs: Math.min(options.requestTimeoutMs ?? remaining, remaining),
        connectTimeoutMs: options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
      });
    },
    { retryMs: options.retryMs ?? RETRY_MS, signal, reattach: () => boxAnswersHealth(options, signal) },
  );
  if (result.isError && isBoxNotice(result.text)) throw new BoxNoticeError(result.text);
  return failIfError(tool, result);
}

/** `GET /v1/runs/self/screen`: alguma chamada desta execucao espera a pessoa? Sem resposta, ou num box sem a rota, nao. */
async function boxSaysScreenWaiting(options: OpenBoxOptions): Promise<boolean> {
  const response = await fetch(boxUrl(options.url, "v1/runs/self/screen"), {
    headers: { authorization: `Bearer ${await options.token()}` },
    signal: AbortSignal.timeout(options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS),
  });
  if (!response.ok) return false;
  return ((await response.json()) as { waiting?: unknown }).waiting === true;
}

async function control(options: OpenBoxOptions, path: string, lastToken: () => string | undefined): Promise<void> {
  const retryMs = Math.min(options.retryMs ?? RETRY_MS, CONTROL_RETRY_MS);
  try {
    await withOutageRetry(
      async () => {
        const response = await fetch(boxUrl(options.url, path), {
          method: "POST",
          // A pessoa recusada ou o auth fora do ar nao impedem de parar o comando: o token anterior ainda vale no box.
          headers: { authorization: `Bearer ${await options.token().catch(lastToken)}` },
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

const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** As instrucoes dos repositorios do workspace; com o box fora do ar, sem a rota ou lento, a execucao segue sem elas. */
async function readRepository(options: OpenBoxOptions, known: readonly string[], signal?: AbortSignal): Promise<RepositoryInstructions | "none" | "unavailable"> {
  const limit = AbortSignal.timeout(options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
  try {
    const url = boxUrl(options.url, "v1/workspace/instructions");
    for (const file of known) url.searchParams.append("known", file);
    const response = await fetch(url, { headers: { authorization: `Bearer ${await options.token()}` }, signal: signal ? AbortSignal.any([signal, limit]) : limit });
    if (response.status === 204) return "none";
    if (response.status !== 200) return "unavailable";
    const { text, files, listed, sections } = (await response.json()) as { text?: unknown; files?: unknown; listed?: unknown; sections?: unknown };
    return typeof text === "string" && text.trim() !== "" ? { text, files: stringsOf(files), listed: stringsOf(listed), sections: stringsOf(sections) } : "none";
  } catch {
    signal?.throwIfAborted();
    return "unavailable";
  }
}

/**
 * Abre o box para uma execucao do `coder` (ADR 0050, opcao B): lista as tools dele e faz delas a capability `workspace`. Cada
 * chamada abre a propria conexao HTTP e leva `idempotency-key: <runId>:<toolCallId>` com o token da execucao: a retomada depois de
 * uma queda do worker repete a chamada com a mesma chave e o box devolve o resultado da primeira, ou espera ela acabar, em vez de
 * rodar de novo (por isso as tools nao tem `replay: "never"`). A trava de comando destrutivo e do box, tambem para o `bash` de um
 * script do codemode. O box fora do ar ao abrir e erro: quem chama roda o papel sem workspace.
 */
export async function openBox(opening: OpenBoxOptions): Promise<BoxSession> {
  let issued: string | undefined;
  const options: OpenBoxOptions = { ...opening, token: async () => (issued = await opening.token()) };
  const { tools: listed, instructions } = await withMcpClient(
    await targetOf(options),
    undefined,
    async (client) => ({
      tools: (await client.listTools(undefined, { timeout: options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS })).tools,
      instructions: client.getInstructions(),
    }),
    options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
  );

  const screenWait = createScreenWait({ ask: () => boxSaysScreenWaiting(options), onChange: options.onScreenWait, pollMs: options.screenPollMs });
  let commands = 0;
  const tools: AnyAgentTool[] = listed.map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description ?? tool.name,
    parameters: tool.inputSchema as AnyAgentTool["parameters"],
    execute: async (toolCallId, params, signal) => {
      const call = () => callBox(options, tool.name, params, idempotencyKeyOf(options.runId, toolCallId), signal, screenWait);
      try {
        const { content } = await (usesComputerScreen(tool.name) ? screenWait.during(call, signal) : call());
        return { content, details: null };
      } finally {
        // Tambem o comando que falhou: o clone pode ter dado certo antes do erro.
        if (tool.name === "bash") commands += 1;
      }
    },
  }));

  const repository = await readRepository(options, []);
  return {
    workspace: { name: WORKSPACE_CAPABILITY, tools, ...(instructions ? { instruction: instructions } : {}) },
    ...(typeof repository === "object" ? { repository } : {}),
    commandsRun: () => commands,
    readRepository: (known, signal) => readRepository(options, known, signal),
    screenWait,
    cancel: () => control(options, "v1/runs/self/cancel", () => issued),
    release: () => control(options, "v1/runs/self/release", () => issued),
  };
}
