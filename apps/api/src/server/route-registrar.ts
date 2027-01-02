import type { OutgoingHttpHeaders } from "node:http";
import { ACCESS_KEY_ROUTES, RUN_DELETE_ROUTES } from "@repo/contracts/access-key";
import { carriesToolContent, type DataOrigin } from "@repo/contracts/data-origin";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { API_REQUEST_TIMEOUT_MS, DEFAULT_BODY_LIMIT_BYTES } from "../config/body-limits";
import { assertWithinLimits } from "../http/input-limits";
import { BadRequestError, ConflictError, HttpError } from "../common/http-errors";
import { httpStatusFor, publicMessageFor } from "../common/http-status";
import { Logger, type LogSink } from "@repo/runtime";
import { type AuthBadgeClaims, type AuthPublicKeys, RUN_CANCELLED_HEADER } from "@repo/runtime/auth-badge";
import type { IdempotencyStore } from "@repo/domain";
import { isStreamRoute, type ApiDeclaredRoute, type ApiRoute, type ApiRouteOperation, type ApiStreamFrame, type ApiStreamRoute } from "../http/api-route";
import { IDEMPOTENCY_KEY_FORMAT, idempotencyRequestHash } from "../http/idempotency/idempotency-key";
import type { AuthenticatedUser } from "../http/request-identity/authenticated-user";
import { authenticateRequest, verifyBadge } from "../http/request-identity/gateway-identity";
import { documentationFor } from "./api-documentation";
import { refusedByOpenRunLimit } from "../api-core/requests/free-limit";
import { SensitiveDataRefusedError } from "../api-core/requests/sensitive-data";
import { maskSensitiveData } from "@repo/sanitizer";

/** O cracha que o auth assinou para o pedido, conferido no `onRequest`: toda rota, e o que nao e rota, so o ve depois dele. */
declare module "fastify" {
  interface FastifyRequest {
    badge: AuthBadgeClaims | null;
  }
}

export interface RegisterApiRoutesOptions {
  /** As chaves publicas do auth (o JWKS dele) com que o cracha de cada pedido e conferido (ADR 0070). Sem elas a API nao sobe. */
  authKeys: AuthPublicKeys;
  /** O relogio (ms) com que o cracha e conferido; so os testes que movem o tempo o trocam. */
  badgeClock?: () => number;
  idempotencyStore: IdempotencyStore;
  logger?: LogSink;
  /** Quantos streams (SSE) a mesma pessoa mantem abertos ao mesmo tempo; o excesso responde 429. Padrao: `MAX_STREAMS_PER_USER`. */
  maxStreamsPerUser?: number;
  /**
   * Chamada em toda requisicao de quem tem o papel `admin` (#461), antes da rota: quem administra e quem tem os artefatos de
   * skills, agentes e roteadoras. Uma falha aqui nao derruba a requisicao.
   */
  onAdmin?: (userId: string) => Promise<void>;
  /**
   * A classe corrente da execucao de um token por execucao, no `agents.db` (ADR 0082). Sem ela, ou sem a execucao, o que o
   * token grava e `tool`.
   */
  runOrigins?: RunOrigins;
}

export interface RunOrigins {
  originOf(runId: string, userId: string): Promise<DataOrigin | undefined>;
  markOutsideRead(runId: string): Promise<void>;
}

/**
 * A classe corrente da execucao de um token por execucao (ADR 0082). As outras credenciais nao tem execucao: `writerOrigin` as
 * resolve sozinha.
 */
async function resolveRunOrigin(actor: AuthenticatedUser, runOrigins: RunOrigins | undefined): Promise<void> {
  if (actor.credential !== "run-token") return;
  actor.origin = (actor.runId ? await runOrigins?.originOf(actor.runId, actor.userId) : undefined) ?? "tool";
}

/**
 * Quantos streams abertos uma pessoa pode ter: cada um segura um socket e uma leitura periodica do `agents.db` enquanto durar,
 * entao sem teto uma sessao so (ou um script) esgota os descritores do processo. Folga para varias abas e telas de execucao.
 */
export const MAX_STREAMS_PER_USER = 10;

/** As rotas declaradas que a chave de acesso abre (ADR 0060), por `METODO /caminho`: rota nova nasce fora. */
const ACCESS_KEY_OPERATIONS = new Set(ACCESS_KEY_ROUTES.map((route) => `${route.method} ${route.path}`));
/** As que so o token por execucao abre: apagar (ADR 0109). */
const RUN_OPERATIONS = new Set([...ACCESS_KEY_OPERATIONS, ...RUN_DELETE_ROUTES.map((route) => `${route.method} ${route.path}`)]);
const opensTo = (credential: AuthBadgeClaims["credential"], route: ApiRouteOperation): boolean =>
  (credential === "run-token" ? RUN_OPERATIONS : ACCESS_KEY_OPERATIONS).has(`${route.method} ${route.path}`);

const BODY_TOO_LARGE = "FST_ERR_CTP_BODY_TOO_LARGE";

/** O que o cliente le de um erro nao previsto: a mensagem dele pode citar SQL, caminho ou configuracao, e fica so no log. */
const UNEXPECTED_ERROR_MESSAGE = "Algo deu errado no servidor. Tente de novo.";
/** Nada se guarda (quase tudo aqui e dado de pessoa) e o tipo nao se adivinha. */
const DEFAULT_HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

const registeredRoutes = new WeakMap<FastifyInstance, string[]>();

/** O registro real das rotas do servidor, `METODO /caminho`, do qual a matriz de isolamento (`test/isolamento`) parte. */
export function registeredRoutesOf(app: FastifyInstance): readonly string[] {
  return registeredRoutes.get(app) ?? [];
}

/**
 * O servidor Fastify da API, com as opcoes que preservam a linha de base HTTP.
 *
 * Sem CORS, em qualquer bind: nenhuma pagina de outra origem fala com a API. O navegador usa o web, que repassa `/api/*` na
 * mesma origem, e quem chega de fora passa pelo gateway Auth. O preflight cai no 404, porque nao ha rota `OPTIONS`.
 */
export function createFastifyInstance(options: { bodyLimit?: number } = {}): FastifyInstance {
  const app = Fastify({
    bodyLimit: options.bodyLimit ?? DEFAULT_BODY_LIMIT_BYTES,
    requestTimeout: API_REQUEST_TIMEOUT_MS,
    // O Express tratava `/api/tasks/` como `/api/tasks`.
    routerOptions: { ignoreTrailingSlash: true },
    logger: false,
    // O caminho que nao se decodifica e respondido antes dos hooks: os cabecalhos vao aqui.
    frameworkErrors: (_error, _request, reply) => {
      const response = reply as unknown as FastifyReply;
      void response.headers(DEFAULT_HEADERS).code(400).send({ error: "Bad Request" });
    },
  });
  const routes: string[] = [];
  registeredRoutes.set(app, routes);
  // O Fastify deriva o `HEAD` de cada `GET`: ele nao e uma rota declarada.
  app.addHook("onRoute", (route) => {
    if (route.method !== "HEAD") routes.push(`${String(route.method)} ${route.url}`);
  });
  // Rota desconhecida e metodo nao registrado mantem o 404 do Express e o mesmo corpo `{ error }`.
  app.setNotFoundHandler((request, reply) => {
    void reply.code(404).send({ error: `Cannot ${request.method} ${request.url}` });
  });
  return app;
}

/**
 * Os parsers preservam o que os clientes veem hoje: JSON invalido e 400 com a
 * mensagem do parser, corpo vazio de JSON vira objeto (a validacao decide), e
 * content-type fora de JSON deixa o corpo ausente.
 */
function configureBodyParsers(app: FastifyInstance): void {
  app.removeContentTypeParser("text/plain");
  app.addContentTypeParser("text/plain", (_request, _payload, done) => done(null, undefined));
  app.addContentTypeParser("application/json", { parseAs: "string" }, (request, body, done) => {
    const text = typeof body === "string" ? body : body.toString("utf8");
    if (text === "") return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch (error) {
      // A mensagem do `JSON.parse` cita um pedaco do corpo. Numa rota de segredo, nada dele volta: a mascara so conhece os
      // formatos comuns. Nas outras, vai mascarada, para a resposta e para o log.
      const { secretBody } = request.routeOptions.config as { secretBody?: boolean };
      done(new BadRequestError(secretBody ? "Invalid JSON" : maskSensitiveData((error as Error).message)), undefined);
    }
  });
  app.addContentTypeParser("*", (_request, _payload, done) => done(null, undefined));
}

function isBodyTooLarge(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === BODY_TOO_LARGE;
}

function header(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

/** `If-None-Match` aceita `*` (qualquer versão) ou uma lista, e um proxy que recomprime pode devolver a tag fraca (`W/`). */
function matchesEntityTag(ifNoneMatch: string | undefined, etag: string): boolean {
  if (ifNoneMatch?.trim() === "*") return true;
  return ifNoneMatch?.split(",").some((candidate) => candidate.trim().replace(/^W\//, "") === etag) ?? false;
}

/**
 * O registrador declarativo: converte `ApiRoute` para o Fastify e aplica a
 * identidade, a idempotencia e o corpo `{ error }`. Nao tem plugins proprios,
 * lifecycle nem regra de negocio.
 */
export function registerApiRoutes(
  app: FastifyInstance,
  routes: readonly ApiDeclaredRoute[],
  options: RegisterApiRoutesOptions,
): void {
  const logger = options.logger ?? new Logger("ApiErrorHandler");
  const streams = new Set<OpenStream>();

  // Um stream aberto mantem o socket vivo: sem acabar com eles antes, `close()` espera ate o cliente ir embora.
  app.addHook("preClose", async () => {
    for (const stream of streams) stream.controller.abort();
    await Promise.all([...streams].map((stream) => stream.finished));
  });

  // Nada passa sem o cracha do auth, nem a documentacao nem a rota que nao existe: a identidade so vem dele.
  app.decorateRequest("badge", null);
  app.addHook("onRequest", async (request, reply) => {
    // Antes da conferencia, para a recusa tambem levar. A leitura com ETag e o stream escrevem a regra deles por cima.
    reply.headers(DEFAULT_HEADERS);
    request.badge = await verifyBadge({ method: request.method, url: request.url, headers: request.headers }, options.authKeys, options.badgeClock);
  });

  configureBodyParsers(app);
  app.setErrorHandler((thrown, request, reply) => {
    const error = refusedByOpenRunLimit(thrown);
    if (isBodyTooLarge(error)) {
      // A linha de base da API, herdada do body-parser do Express: o excesso e
      // 500 com esta mensagem, nao 413.
      logger.error("request entity too large");
      reply.code(500).send({ error: "request entity too large" });
      return;
    }

    const status = httpStatusFor(error);
    const message = error instanceof Error ? error.message : "Invalid request";
    if (error instanceof SensitiveDataRefusedError) {
      // O log do bloqueio traz so o tipo e a rota declarada: nem o texto, nem os ids do caminho.
      logger.warn(`${status} — sensitive_data (${error.kind}) em ${request.method} ${request.routeOptions.url}`);
    } else if (status >= 500) {
      logger.error(maskSensitiveData(message), error instanceof Error && error.stack ? maskSensitiveData(error.stack) : undefined);
    } else {
      logger.warn(maskSensitiveData(`${status} — ${message}`));
    }
    // O 500 sem `HttpError` e a reserva de `httpStatusFor`: ninguem escreveu aquela mensagem para quem pediu.
    // O log acima guarda a mensagem de origem; quem pediu nao distingue o que e de outra pessoa do que nao existe.
    const answer = status === 500 && !(error instanceof HttpError) ? UNEXPECTED_ERROR_MESSAGE : (publicMessageFor(error) ?? message);
    reply.code(status).send({ error: answer, ...(error instanceof HttpError ? error.details : undefined) });
  });

  for (const route of routes) {
    app.route({
      method: route.method,
      url: route.path,
      ...(route.bodyLimit === undefined ? undefined : { bodyLimit: route.bodyLimit }),
      config: { secretBody: route.secretBody === true },
      handler: isStreamRoute(route)
        ? (request, reply) => handleStream(route, request, reply, options, streams, logger)
        : (request, reply) => handleRoute(route, request, reply, options),
    });
  }
}

/**
 * A documentacao do servidor: o documento e a referencia interativa saem das
 * rotas registradas, sem reflection. As duas rotas sao publicas e ficam fora da
 * autenticacao do gateway.
 */
export async function registerDocumentation(
  app: FastifyInstance,
  routes: readonly ApiRouteOperation[],
): Promise<void> {
  const documentation = await documentationFor(routes);
  app.get("/openapi.json", (_request, reply) => {
    void reply.type("application/json; charset=utf-8").send(documentation.document);
  });
  app.get("/docs", (_request, reply) => {
    void reply.type("text/html; charset=utf-8").send(documentation.html);
  });
}

async function notifyAdmin(actor: { userId: string; admin?: boolean }, options: RegisterApiRoutesOptions): Promise<void> {
  if (actor.admin !== true || !options.onAdmin) return;
  try {
    await options.onAdmin(actor.userId);
  } catch (error) {
    options.logger?.error("falha ao preparar os artefatos de quem administra", error instanceof Error ? error.stack : String(error));
  }
}

async function handleRoute(
  route: ApiRoute,
  request: FastifyRequest,
  reply: FastifyReply,
  options: RegisterApiRoutesOptions,
): Promise<unknown> {
  // So um GET marcado atende o visitante, mesmo que uma rota de escrita venha marcada por engano.
  const actor = authenticateRequest(route.authentication, request.badge as AuthBadgeClaims, {
    sharedRead: route.method === "GET" && route.sharedRead === true,
    accessKey: opensTo((request.badge as AuthBadgeClaims).credential, route),
    sessionOnly: route.sessionOnly,
  });
  await notifyAdmin(actor, options);
  assertWithinLimits(request, route.inputLimits);
  await resolveRunOrigin(actor, options.runOrigins);
  const execute = () =>
    route.handler({
      params: request.params as Record<string, string | undefined>,
      query: request.query as Record<string, string | string[] | undefined>,
      body: request.body,
      headers: request.headers,
      actor,
      runCancelled: (runId) => void reply.header(RUN_CANCELLED_HEADER, runId),
    });

  const result = route.idempotent
    ? await runIdempotent(route, request, reply, options.idempotencyStore, actor.userId, execute)
    : await execute();

  // A execucao que rele um registro `tool` passa a `tool` antes de a resposta sair (ADR 0082).
  if (actor.credential === "run-token" && actor.runId && actor.origin !== "tool" && carriesToolContent(result)) {
    await options.runOrigins?.markOutsideRead(actor.runId);
  }

  if (route.entityTag) {
    const etag = `"${route.entityTag(result)}"`;
    // `no-cache` guarda a copia, mas manda revalidar a cada leitura; com `no-store` quem guarda a copia e so o app, em memoria.
    reply.header("etag", etag).header("cache-control", route.noStore ? "private, no-store" : "private, no-cache");
    if (matchesEntityTag(header(request, "if-none-match"), etag)) return reply.code(304).send();
  }

  const status =route.statusWhenEmpty !== undefined && result === undefined ? route.statusWhenEmpty : route.status;
  if (status === 204) return reply.code(204).send();
  return reply.code(status).send(result);
}

/** O que o store guarda quando a operacao concluiu sem corpo (um 204): a edicao tambem repete como o primeiro resultado. */
const NO_CONTENT = { noContent: true };
/** Estrutural: depois de ir e voltar do banco, a resposta guardada e outro objeto. */
const isNoContent = (response: unknown): boolean => JSON.stringify(response) === JSON.stringify(NO_CONTENT);

async function runIdempotent(
  route: ApiRoute,
  request: FastifyRequest,
  reply: FastifyReply,
  store: IdempotencyStore,
  userId: string,
  execute: () => Promise<unknown> | unknown,
): Promise<unknown> {
  const key = header(request, "idempotency-key");
  if (!key) return execute();
  if (!IDEMPOTENCY_KEY_FORMAT.test(key)) throw new BadRequestError("Invalid Idempotency-Key");

  const ref = { userId, scope: route.path, key };
  const claim = await store.claim({ ...ref, requestHash: idempotencyRequestHash(request.body, request.params) });
  switch (claim.kind) {
    case "replay":
      reply.header("Idempotent-Replayed", "true");
      return isNoContent(claim.response) ? undefined : claim.response;
    case "in_progress":
      throw new ConflictError("A request with this Idempotency-Key is in progress");
    case "mismatch":
      throw new HttpError(422, "Idempotency-Key was already used with a different request");
    case "claimed": {
      let result: unknown;
      try {
        result = await execute();
      } catch (error) {
        await store.release(ref).catch(() => undefined);
        throw error;
      }
      // A resposta guardada nunca e `undefined`: o store trata a ausencia dela como "em andamento".
      await store.complete({ ...ref, response: result === undefined ? NO_CONTENT : result });
      return result;
    }
  }
}

/** Um stream aberto: o que o fecha do lado do servidor e a promessa de ele ter acabado. */
interface OpenStream {
  /** De quem e o stream: a conta do teto por pessoa. */
  userId: string;
  controller: AbortController;
  finished: Promise<void>;
  /** Conta no teto por pessoa; o long poll do app do computador nao (um por computador, ver `ApiRouteOperation.longPoll`). */
  metered: boolean;
}

function formatFrame(frame: ApiStreamFrame): string {
  if ("comment" in frame) return `: ${frame.comment}\n\n`;
  return `${frame.id === undefined ? "" : `id: ${frame.id}\n`}data: ${JSON.stringify(frame.data)}\n\n`;
}

/**
 * Uma rota de stream (SSE). A identidade e a abertura (`route.stream`) rodam antes de qualquer byte: um erro ainda e a
 * resposta de erro comum. Depois o registrador toma o socket (`hijack`), manda os cabecalhos e um comentario na mesma hora
 * (para o gateway e os proxies verem a resposta comecar) e escreve cada frame sem acumular. O `AbortSignal` aborta quando o
 * cliente vai embora e quando o servidor fecha.
 */
async function handleStream(
  route: ApiStreamRoute,
  request: FastifyRequest,
  reply: FastifyReply,
  options: RegisterApiRoutesOptions,
  streams: Set<OpenStream>,
  logger: LogSink,
): Promise<FastifyReply | undefined> {
  // Um stream segura um socket por muito tempo e nao esta no alcance da chave de acesso: exige sessao.
  const actor = authenticateRequest(route.authentication, request.badge as AuthBadgeClaims, { sharedRead: false, sessionOnly: route.sessionOnly });
  const limit = options.maxStreamsPerUser ?? MAX_STREAMS_PER_USER;
  let openByUser = 0;
  for (const stream of streams) if (stream.metered && stream.userId === actor.userId) openByUser += 1;
  // A conta e a reserva acontecem sem `await` entre elas: duas aberturas ao mesmo tempo nao passam as duas pelo ultimo lugar.
  if (!route.longPoll && openByUser >= limit) throw new HttpError(429, "Too many open streams", { limit });
  assertWithinLimits(request, route.inputLimits);
  const controller = new AbortController();
  let finish!: () => void;
  const open: OpenStream = { userId: actor.userId, controller, finished: new Promise<void>((resolve) => (finish = resolve)), metered: !route.longPoll };
  streams.add(open);
  let hijacked = false;
  try {
    const frames = await route.stream(
      {
        params: request.params as Record<string, string | undefined>,
        query: request.query as Record<string, string | string[] | undefined>,
        body: request.body,
        headers: request.headers,
        actor,
        runCancelled: (runId) => void reply.header(RUN_CANCELLED_HEADER, runId),
      },
      controller.signal,
    );
    if (!frames) return reply.code(route.statusWhenEmpty ?? 204).send();

    reply.hijack();
    hijacked = true;
    const raw = reply.raw;
    raw.writeHead(route.status, {
      ...(reply.getHeaders() as OutgoingHttpHeaders),
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    raw.once("close", () => controller.abort());
    raw.write("retry: 2000\n: open\n\n");

    for await (const frame of frames) {
      if (controller.signal.aborted || raw.destroyed) break;
      if (!raw.write(formatFrame(frame))) {
        await new Promise<void>((resolve) => {
          raw.once("drain", resolve);
          raw.once("close", resolve);
        });
      }
    }
    raw.end();
  } catch (error) {
    if (!hijacked) throw error;
    logger.error(`Stream ${route.path} failed`, error instanceof Error ? error.stack : undefined);
    reply.raw.destroy();
  } finally {
    controller.abort();
    streams.delete(open);
    finish();
  }
  return reply;
}
