import { Readable } from "node:stream";
import type { FastifyReply, FastifyRequest } from "fastify";
import { MCP_PATH, RUN_DELETE_ALLOWED, RUN_DELETE_HEADER } from "@repo/contracts/access-key";
import { SHARE_TOKEN_HEADER } from "@repo/contracts/share-link";
import { BADGE_HEADER, RUN_CANCELLED_HEADER } from "@repo/runtime/auth-badge";
import type { RuntimeEnv } from "../../config/env";
import type { BadgeIdentity, BadgeSigner } from "../../features/gateway-badge/issue-badge.usecase";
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
 * O que o cliente nao pode dizer a API: a propria credencial e o segredo do link. A identidade e o cracha, que so o auth assina:
 * os `x-auth-*` (o cracha entre eles) saem pelo prefixo.
 */
const DROPPED_HEADERS = ["host", "content-length", "authorization", "transfer-encoding", "connection", SHARE_TOKEN_HEADER];

/** O modelo que o agente declara, e que a API grava como autoria do que ele escreve. */
const MODEL_HEADERS = ["x-braid-model-provider", "x-braid-model"];

/** So um agente declara modelo, e um agente entra com a chave de acesso ou com o token da execucao: das demais credenciais ele sai. */
const declaresModel = (identity: BadgeIdentity): boolean => identity.credential === "access-key" || identity.credential === "run-token";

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
  ...MODEL_HEADERS,
];

const headerValue = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value.join(", ") : value);

export interface ForwardToApiOptions {
  /** O que o proprio auth assinou para outro conferidor (a credencial da tela). */
  extraHeaders?: Readonly<Record<string, string>>;
  /** A API disse que o pedido cancelou esta execucao (ADR 0087). */
  runCancelled?: (runId: string) => Promise<void>;
}

/**
 * Encaminha a requisição para a API com o cracha (ADR 0070): a identidade que o gateway validou, assinada e amarrada a este
 * metodo e a este caminho, que sao os que a API vai receber. Todo `x-auth-*` que o cliente mandou é descartado: só o gateway
 * fala por si.
 */
export async function forwardToApi(
  env: Pick<RuntimeEnv, "apiServiceUrl">,
  badges: BadgeSigner,
  request: FastifyRequest,
  reply: FastifyReply,
  identity: BadgeIdentity,
  { extraHeaders = {}, runCancelled }: ForwardToApiOptions = {},
): Promise<void> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (DROPPED_HEADERS.includes(name) || name.startsWith("x-auth-")) continue;
    if (MODEL_HEADERS.includes(name) && !declaresModel(identity)) continue;
    const text = headerValue(value);
    if (text !== undefined) headers.set(name, text);
  }
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
  // O mesmo `URL` que `relay` chama: o caminho assinado e o que a API recebe, byte a byte.
  const url = gatewayUrlOf(request.url, env.apiServiceUrl);
  headers.set(BADGE_HEADER, await badges.sign({ audience: "api", method: request.method, path: `${url.pathname}${url.search}` }, identity));

  await relay(url, headers, request, reply, runCancelled);
}

/**
 * Entrega o `/mcp` ao `apps/mcp`, com a chave que o auth acabou de conferir: e com ela que o MCP chama a API de volta, por
 * aqui. Vai o cracha do MCP (a pessoa e a credencial conferidas, amarrados a este metodo e a `/mcp`), nao a identidade solta.
 */
export async function forwardToMcp(
  env: Pick<RuntimeEnv, "mcpServiceUrl">,
  badges: BadgeSigner,
  request: FastifyRequest,
  reply: FastifyReply,
  identity: BadgeIdentity,
): Promise<void> {
  const headers = new Headers();
  for (const name of MCP_HEADERS) {
    const text = headerValue(request.headers[name]);
    if (text !== undefined) headers.set(name, text);
  }
  // Mostrar as ferramentas de apagar e do worker, para uma execucao (ADR 0109): a chave de acesso nao o pede.
  if (identity.credential === "run-token" && headerValue(request.headers[RUN_DELETE_HEADER]) === RUN_DELETE_ALLOWED) headers.set(RUN_DELETE_HEADER, RUN_DELETE_ALLOWED);
  const url = new URL(MCP_PATH, env.mcpServiceUrl);
  headers.set(BADGE_HEADER, await badges.sign({ audience: "mcp", method: request.method, path: url.pathname }, identity));
  await relay(url, headers, request, reply);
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
async function relay(
  upstreamUrl: URL,
  headers: Headers,
  request: FastifyRequest,
  reply: FastifyReply,
  runCancelled?: (runId: string) => Promise<void>,
): Promise<void> {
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
  // Antes de a resposta sair: quem pediu o cancelamento ja encontra o token cortado.
  const cancelled = upstream.ok ? upstream.headers.get(RUN_CANCELLED_HEADER) : null;
  if (cancelled && runCancelled) {
    await runCancelled(cancelled);
  }
  reply.code(upstream.status);
  upstream.headers.forEach((value, name) => {
    // O aviso da execucao cancelada e entre a API e o auth.
    if (name !== "content-length" && name !== "transfer-encoding" && name !== RUN_CANCELLED_HEADER) reply.header(name, value);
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
