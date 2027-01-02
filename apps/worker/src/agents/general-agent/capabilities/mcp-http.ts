import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

/** O formato que a API e o box aceitam no `Idempotency-Key`. */
const KEY_FORMAT = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * A chave de idempotencia de uma chamada de ferramenta: `<runId>:<toolCallId>` (ADR 0053). E a mesma toda vez que a chamada se
 * repete (a retomada de uma execucao que caiu antes do resultado), e e isso que faz a escrita nao duplicar. O id da chamada
 * vem do provedor e pode ter caractere que a API recusa ou passar do limite: ai a chave usa o hash dele, que tambem e estavel.
 */
export function idempotencyKeyOf(runId: string, toolCallId: string): string {
  const plain = `${runId}:${toolCallId}`;
  if (KEY_FORMAT.test(plain)) return plain;
  return `${runId}:${createHash("sha256").update(toolCallId).digest("hex")}`;
}

/** Para onde vai a chamada: um servidor MCP por HTTP e o token da execucao (o `apps/mcp` e o box do coder falam assim). */
export interface McpHttpTarget {
  /** O endereco do endpoint MCP (`.../mcp`). */
  url: URL | string;
  /** O token por execucao que o worker assina (`run-token.ts`); vai como `Authorization: Bearer`. Sem ele, quem poe e o `fetch`. */
  token?: string;
  /** O `fetch` do transporte: o do token do auth (`fetchWithRunCredential`), ou o que os testes trocam. */
  fetch?: typeof fetch;
  /** Cabecalhos a mais em toda chamada. */
  headers?: Readonly<Record<string, string>>;
}

/**
 * Um cliente MCP novo para uma conexao: a chave de idempotencia e um cabecalho da requisicao, e muda a cada chamada de ferramenta,
 * entao cada chamada abre a propria conexao. `connectTimeoutMs` sem valor deixa o prazo padrao do SDK.
 */
export async function withMcpClient<T>(target: McpHttpTarget, key: string | undefined, use: (client: Client) => Promise<T>, connectTimeoutMs?: number): Promise<T> {
  const client = new Client({ name: "braid-worker", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(target.url), {
    ...(target.fetch ? { fetch: target.fetch } : {}),
    requestInit: { headers: { ...target.headers, ...(target.token ? { authorization: `Bearer ${target.token}` } : {}), ...(key ? { "idempotency-key": key } : {}) } },
  });
  try {
    await client.connect(transport, connectTimeoutMs === undefined ? undefined : { timeout: connectTimeoutMs });
    return await use(client);
  } finally {
    await client.close().catch(() => undefined);
  }
}

type Block = { type: string; text?: string; data?: string; mimeType?: string };
export type McpContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** O texto e as imagens do resultado, como o pi os entende; qualquer outro bloco (recurso, audio) as tools nao devolvem. */
export function contentOf(blocks: unknown): McpContent[] {
  const content: McpContent[] = [];
  for (const block of Array.isArray(blocks) ? (blocks as Block[]) : []) {
    if (block.type === "text" && typeof block.text === "string") content.push({ type: "text", text: block.text });
    else if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string") {
      content.push({ type: "image", data: block.data, mimeType: block.mimeType });
    }
  }
  return content;
}

/** O resultado de uma chamada: o conteudo para o modelo, o texto dele e se a tool disse que falhou. */
export interface McpToolResult {
  content: McpContent[];
  text: string;
  isError: boolean;
}

/** O codigo do erro, ou o de quem o causou (o `fetch` do Node guarda o do undici em `cause`). */
function codeOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = current.cause;
  }
  return undefined;
}

/** O fetch do Node corta a resposta que demora mais de 5 min sem um byte (`headersTimeout`) ou sem corpo (`bodyTimeout`) do undici. */
export function isFetchOverrun(error: unknown): boolean {
  const code = codeOf(error);
  return code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT";
}

/**
 * Erro de rede: conexao recusada ou derrubada (`ECONN*`, `UND_ERR_SOCKET`), `fetch failed`, o `terminated` de um corpo cortado e o
 * aviso do transporte de que o fluxo SSE da resposta caiu (`SSE stream disconnected`, que ele so entrega por `onerror`).
 */
export function isNetworkError(error: unknown): boolean {
  if (isFetchOverrun(error)) return false;
  const code = codeOf(error);
  if (code !== undefined && (code.startsWith("ECONN") || code === "UND_ERR_SOCKET" || code === "EPIPE")) return true;
  if (error instanceof TypeError) return error.message === "fetch failed" || error.message === "terminated";
  return error instanceof Error && error.message.startsWith("SSE stream disconnected");
}

/**
 * Chama uma tool do servidor MCP, numa conexao propria. Um corte de rede que o transporte so avisa por `onerror` (uma resposta
 * em fluxo que cai no meio) tambem rejeita a chamada, em vez de a deixar pendurada ate o prazo.
 */
export async function callMcpTool(
  target: McpHttpTarget,
  call: { name: string; arguments: Record<string, unknown>; key?: string; signal?: AbortSignal; timeoutMs: number; connectTimeoutMs?: number },
): Promise<McpToolResult> {
  return withMcpClient(
    target,
    call.key,
    async (client) => {
      const cut = new Promise<never>((_, reject) => {
        client.onerror = (error) => {
          if (isNetworkError(error) || isFetchOverrun(error)) reject(error);
        };
      });
      cut.catch(() => undefined);
      const result = await Promise.race([client.callTool({ name: call.name, arguments: call.arguments }, undefined, { signal: call.signal, timeout: call.timeoutMs }), cut]);
      const content = contentOf(result.content);
      return { content, text: textOf(content), isError: result.isError === true };
    },
    call.connectTimeoutMs,
  );
}

/** O texto dos blocos de texto, um por linha. */
export const textOf = (content: readonly McpContent[]): string => content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

/** Uma tool que respondeu `isError` e erro desta ferramenta para o modelo; o resultado bom passa. */
export function failIfError(tool: string, result: McpToolResult): McpToolResult {
  if (result.isError) throw new Error(result.text || `The tool ${tool} failed`);
  return result;
}
