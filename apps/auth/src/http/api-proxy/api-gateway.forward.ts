import { Readable } from "node:stream";
import type { FastifyReply, FastifyRequest } from "fastify";
import { MCP_PATH } from "@repo/contracts/access-key";
import { SHARE_TOKEN_HEADER } from "@repo/contracts/share-link";
import type { RuntimeEnv } from "../../config/env";
import { gatewayUrlOf } from "./gateway-path";

/**
 * Os streams abertos. Um stream mantem a conexao viva: sem aborta-los antes, `close()` do servidor esperaria o cliente ir
 * embora (ate a tolerancia do desligamento do pod). Um processo tem um servidor, entao o conjunto e do modulo.
 */
const openStreams = new Set<AbortController>();

/** Aborta o upstream de todo stream aberto; o servidor chama ao fechar. */
export function abortOpenGatewayStreams(): void {
  for (const controller of openStreams) controller.abort();
}

/**
 * O que o cliente nao pode dizer a API: a propria credencial e a proveniencia (a execucao que escreveu), que so quem confere a
 * credencial preenche. Os `x-auth-*` saem pelo prefixo.
 */
const DROPPED_HEADERS = ["host", "content-length", "authorization", "transfer-encoding", "connection", "x-braid-run-id", SHARE_TOKEN_HEADER];

/** O que o MCP recebe: o protocolo, o modelo que o agente declarou e a chave. Todo outro cabecalho do cliente fica no auth. */
const MCP_HEADERS = [
  "authorization",
  "content-type",
  "accept",
  "user-agent",
  "mcp-protocol-version",
  "mcp-session-id",
  "last-event-id",
  "idempotency-key",
  "x-braid-model-provider",
  "x-braid-model",
];

const headerValue = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value.join(", ") : value);

/**
 * Encaminha a requisição para a API com a identidade que o gateway validou.
 * Todo `x-auth-*` que o cliente mandou é descartado: só o gateway fala por si.
 */
export async function forwardToApi(
  env: Pick<RuntimeEnv, "apiServiceUrl" | "internalServiceKey">,
  request: FastifyRequest,
  reply: FastifyReply,
  identity: Readonly<Record<string, string>>,
): Promise<void> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (DROPPED_HEADERS.includes(name) || name.startsWith("x-auth-")) continue;
    const text = headerValue(value);
    if (text !== undefined) headers.set(name, text);
  }
  const gatewayKey = env.internalServiceKey;
  if (!gatewayKey) throw new Error("AUTH_INTERNAL_SERVICE_KEY is not configured");
  headers.set("x-auth-gateway-key", gatewayKey);
  for (const [name, value] of Object.entries(identity)) headers.set(name, value);

  await relay(gatewayUrlOf(request.url, env.apiServiceUrl), headers, request, reply);
}

/**
 * Entrega o `/mcp` ao `apps/mcp`, com a chave que o auth acabou de conferir: e com ela que o MCP chama a API de volta, por
 * aqui. Nao vai identidade nem a chave interna.
 */
export async function forwardToMcp(env: Pick<RuntimeEnv, "mcpServiceUrl">, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const headers = new Headers();
  for (const name of MCP_HEADERS) {
    const text = headerValue(request.headers[name]);
    if (text !== undefined) headers.set(name, text);
  }
  await relay(new URL(MCP_PATH, env.mcpServiceUrl), headers, request, reply);
}

/**
 * O corpo chega aqui já validado e limitado pelo parser da rota; o destino recebe
 * o mesmo JSON compacto que o Express reenviava, e a resposta volta com status,
 * headers e bytes do upstream.
 *
 * Um stream (`text/event-stream`, o SSE de `/api/agent-runs/:id/stream`) nao e guardado: os bytes passam a medida que
 * chegam, e o cliente que vai embora aborta a conexao com o upstream (que, por sua vez, para o stream dele). Qualquer outra
 * resposta continua lida inteira antes de responder.
 */
async function relay(upstreamUrl: URL, headers: Headers, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  // O fim da conexao do cliente (nao da requisicao, que ja foi lida) e o que aborta o upstream.
  const abort = new AbortController();
  const onClientClose = () => abort.abort();
  reply.raw.once("close", onClientClose);
  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : JSON.stringify(request.body ?? {}),
      signal: abort.signal,
    });
  } catch (error) {
    reply.raw.off("close", onClientClose);
    throw error;
  }
  reply.code(upstream.status);
  upstream.headers.forEach((value, name) => {
    if (name !== "content-length" && name !== "transfer-encoding") reply.header(name, value);
  });
  if (upstream.body && isStreamResponse(upstream)) {
    reply.header("x-accel-buffering", "no");
    openStreams.add(abort);
    const stream = Readable.fromWeb(upstream.body as never);
    // O upstream que cai ou e abortado derruba a resposta ao cliente, que reconecta com o cursor.
    stream.once("error", () => reply.raw.destroy());
    reply.send(stream);
    // O handler so termina com o stream: se voltasse antes, o Fastify mandaria uma segunda resposta, vazia, no lugar dele.
    await new Promise<void>((resolve) => reply.raw.once("close", resolve));
    openStreams.delete(abort);
    return;
  }
  reply.raw.off("close", onClientClose);
  reply.send(Buffer.from(await upstream.arrayBuffer()));
}

function isStreamResponse(response: Response): boolean {
  return (response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/event-stream");
}
