import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type { Server } from "node:http";
import type { BlockList } from "node:net";
import { ulid } from "ulid";
import { CLIENT_ADDRESS_HEADER, clientAddressOf } from "../common/client-address";
import { ConsoleAuthLogger, type AuthLogger } from "../common/logger";
import { hostFilter } from "../common/public-hosts";
import { resolveRequestContext, type RequestContext } from "../common/request-context";
import { SECURITY_POLICY } from "../config/security-policy";
import type { AuthenticatedActor } from "../domain/users/user";
import { abortOpenGatewayStreams } from "../http/api-proxy/api-gateway.forward";
import { toAuthErrorResponse } from "../http/auth-error-response";
import { documentationRoutes } from "./documentation.routes";
import { authFeatureRoutes, type AuthFeatureDependencies } from "./feature.routes";
import { createAuthGuards, type AuthGuardDependencies, type AuthGuards } from "./guards";
import { healthRoutes, type HealthRouteDependencies } from "./health.routes";
import { jwksRoutes, type JwksRouteDependencies } from "./jwks.routes";
import { apiProxyRoutes, type ApiProxyDependencies } from "./proxy.routes";
import { registerAuthRoutes, type AuthRoute } from "./routes";

export type { AuthRoute } from "./routes";

declare module "fastify" {
  interface FastifyRequest {
    authContext: RequestContext;
    /** O ator validado pelo guard da rota. */
    actor?: AuthenticatedActor;
  }
}

/**
 * O que as rotas do servidor precisam: banco para readiness, chave para JWKS,
 * guards de sessão, os use cases das features já migradas e, quando ligado, o
 * proxy Auth -> API.
 */
export type AuthHttpServerDependencies = HealthRouteDependencies &
  JwksRouteDependencies &
  AuthGuardDependencies &
  AuthFeatureDependencies & {
    /** Quando presente, o próprio Fastify serve o proxy Auth -> API. */
    readonly proxy?: ApiProxyDependencies;
  };

export interface AuthHttpServerOptions {
  readonly dependencies: AuthHttpServerDependencies;
  readonly logger?: AuthLogger;
  /** De quem o cabecalho de endereco vale (ADR 0083); sem lista, vale sempre o socket. */
  readonly trustedProxies?: BlockList;
  /** Os nomes publicos por que o servidor responde (ADR 0083); sem lista, qualquer `Host` vale. */
  readonly publicHosts?: readonly string[];
  /** O prazo para receber o pedido inteiro; sem valor, o da politica. So os testes o encurtam. */
  readonly requestTimeoutMs?: number;
  /** `/docs` e `/openapi.json`; em producao nao existem (404). */
  readonly documentation?: boolean;
  /** Rotas adicionais (as suítes registram sondas de contrato por aqui). */
  readonly routes?: readonly AuthRoute[];
}

export interface AuthHttpServer {
  readonly fastify: FastifyInstance;
  /** O registro real das rotas, `METODO /caminho` (`ALL` para a operacao de qualquer metodo), completo depois do `listen`. */
  readonly routes: readonly string[];
  readonly server: Server;
  listen(port: number, host: string): Promise<string>;
  close(): Promise<void>;
}

/** As sondas de saude: o kubelet chama pelo IP do pod, entao elas respondem por qualquer nome. */
const ANY_HOST_ROUTES = new Set(["/health/live", "/health/ready"]);

const firstHeader = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

function badRequest(message: string): Error {
  return Object.assign(new Error(message), { statusCode: 400 });
}

/**
 * O parser das rotas do proxy reproduz o `json()` do Express: corpo vazio vira
 * `{}`, só objeto/array é aceito e JSON malformado é 400 antes da autenticação.
 * O `parseAs: "buffer"` entrega o corpo cru ao leitor; o limite vem da rota.
 */
function parseProxyJsonBody(
  _request: FastifyRequest,
  body: Buffer,
  done: (error: Error | null, result?: unknown) => void,
): void {
  const text = body.toString("utf8");
  if (text.length === 0) {
    done(null, {});
    return;
  }
  try {
    const value = JSON.parse(text) as unknown;
    if (value === null || typeof value !== "object") {
      done(badRequest("invalid JSON body"), undefined);
      return;
    }
    done(null, value);
  } catch {
    done(badRequest("invalid JSON body"), undefined);
  }
}

/**
 * Os parsers do proxy vivem num escopo filho próprio. O escopo raiz continua
 * sem parser, e as rotas públicas (health, JWKS, documentação e sondas) não
 * pagam o custo de ler corpo. O limite de cada rota vem declarado nela.
 */
function registerProxyRoutes(
  fastify: FastifyInstance,
  proxy: ApiProxyDependencies,
  guards: AuthGuards,
): void {
  fastify.addHook("preClose", async () => abortOpenGatewayStreams());
  void fastify.register(async (scope) => {
    scope.addContentTypeParser("application/json", { parseAs: "buffer" }, parseProxyJsonBody);
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_request, _body, done) => {
      done(null, undefined);
    });
    registerAuthRoutes(scope, apiProxyRoutes(proxy), guards);
  });
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("statusCode" in error)) return undefined;
  const status = (error as { statusCode?: unknown }).statusCode;
  return typeof status === "number" ? status : undefined;
}

/**
 * O Express das rotas antigas não reconhecia `text/plain` nem corpo sem
 * content-type: o parser ignorava e a validação respondia 400. O Fastify recusa
 * antes, com 415; aqui a borda volta ao contrato observado.
 */
function transportStatus(status: number | undefined): number | undefined {
  return status === 415 ? 400 : status;
}

/** O parser JSON das rotas migradas, no escopo filho que as contém. */
function addMigratedBodyParsers(fastify: FastifyInstance): void {
  fastify.addContentTypeParser(
    "application/json",
    { parseAs: "string", bodyLimit: SECURITY_POLICY.maxRequestBodyBytes },
    (_request, body, done) => {
      try {
        done(null, JSON.parse(typeof body === "string" ? body : body.toString("utf8")));
      } catch {
        const error = new Error("invalid json body") as Error & { statusCode: number };
        error.statusCode = 400;
        done(error);
      }
    },
  );
}

/**
 * Em toda resposta, inclusive as que o gateway repassa da API: o navegador nao adivinha o tipo do conteudo e nenhum site abre
 * uma pagina daqui (`/docs`) dentro da sua. Nao ha CORS de proposito: o navegador usa o web, que repassa na mesma origem.
 */
const SECURITY_HEADERS = {
  // O padrao de toda resposta, porque quase todas levam credencial ou dado de pessoa. Quem tem regra propria (o JWKS e o que a
  // API manda pelo gateway: a leitura com ETag e o stream) a escreve por cima.
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  "Referrer-Policy": "strict-origin-when-cross-origin",
} as const;

/**
 * HSTS so quando o pedido publico foi https, o que quem diz e o `cf-visitor` da Cloudflare (o HTTPS termina nela). Sem
 * `includeSubDomains` e sem `preload`, como no web.
 */
const publicHttps = (cfVisitor: string | string[] | undefined): boolean => /"scheme":\s*"https"/.test(firstHeader(cfVisitor) ?? "");

/**
 * Anota cada rota que o servidor registra, inclusive as dos escopos filhos: e o registro de que a matriz de isolamento
 * (`test/isolamento`) parte. O `HEAD` o Fastify deriva do `GET`, e a operacao de qualquer metodo vira `ALL`.
 */
export function collectRoutes(fastify: FastifyInstance): readonly string[] {
  const routes: string[] = [];
  fastify.addHook("onRoute", (route) => {
    if (route.method !== "HEAD") routes.push(`${Array.isArray(route.method) ? "ALL" : route.method} ${route.url}`);
  });
  return routes;
}

/**
 * O servidor Fastify do Auth. Ele serve sozinho todas as rotas declaradas:
 * infraestrutura, proxies e features.
 *
 * O escopo raiz continua sem parsers de propósito: health, JWKS, documentação
 * e sondas não leem corpo. Cada família que precisa de corpo ganha um escopo
 * filho com os seus parsers: as features com o JSON comum e o proxy com o
 * `json()` do Express e o limite declarado em cada rota.
 */
export function createAuthHttpServer(options: AuthHttpServerOptions): AuthHttpServer {
  const logger = options.logger ?? new ConsoleAuthLogger();
  const requestTimeout = options.requestTimeoutMs ?? SECURITY_POLICY.requestReceiveTimeoutMs;
  const fastify = Fastify({
    logger: false,
    routerOptions: { ignoreTrailingSlash: true },
    // O caminho que nao se decodifica e respondido antes dos hooks: os cabecalhos vao aqui.
    frameworkErrors: (_error, _request, reply) => {
      const response = reply as unknown as FastifyReply;
      void response.headers(SECURITY_HEADERS).code(400).send({ code: "invalid_request" });
    },
    // Sem isto o Fastify deixa o pedido sem prazo nenhum. O Node confere os prazos de tempos em tempos (30 s por padrao).
    requestTimeout,
    http: { connectionsCheckingInterval: Math.min(requestTimeout, 30_000) },
  });
  // O Node troca os dois prazos quando o dos cabecalhos e maior que o do pedido: ele nunca passa do outro.
  fastify.server.headersTimeout = Math.min(fastify.server.headersTimeout, requestTimeout);
  fastify.removeAllContentTypeParsers();
  const routes = collectRoutes(fastify);

  const guards = createAuthGuards(options.dependencies);
  const acceptsHost = hostFilter(options.publicHosts);

  fastify.decorateRequest("authContext", null as unknown as RequestContext);
  fastify.addHook("onRequest", async (request: FastifyRequest, reply: FastifyReply) => {
    const context = resolveRequestContext({
      receivedCorrelationId: firstHeader(request.headers["x-correlation-id"]),
      ipAddress: clientAddressOf(request.socket.remoteAddress ?? null, request.headers[CLIENT_ADDRESS_HEADER], options.trustedProxies),
      userAgent: firstHeader(request.headers["user-agent"]),
    });
    request.authContext = context;
    reply.header("X-Correlation-Id", context.correlationId);
    reply.headers(SECURITY_HEADERS);
    if (publicHttps(request.headers["cf-visitor"])) reply.header("Strict-Transport-Security", "max-age=31536000");
    if (!acceptsHost(request.headers.host) && !ANY_HOST_ROUTES.has(request.routeOptions.url ?? "")) {
      // O nome recusado vai para o log, cortado: e o que diz qual endereco faltou na lista.
      logger.error({ correlationId: context.correlationId, status: 421, error: "unknown_host", message: String(request.headers.host ?? "").slice(0, 100) });
      return reply.code(421).send({ code: "misdirected_request" });
    }
    return undefined;
  });

  fastify.setErrorHandler((error, request, reply) => {
    const correlationId = request.authContext?.correlationId ?? ulid();
    const mapped = toAuthErrorResponse(error, {
      correlationId,
      logger,
      status: transportStatus(statusOf(error)),
    });
    for (const [name, value] of Object.entries(mapped.headers)) reply.header(name, value);
    reply.code(mapped.status);
    return mapped.body === undefined ? reply.send() : reply.send(mapped.body);
  });

  fastify.setNotFoundHandler((_request, reply) => reply.code(404).send({ code: "not_found" }));

  registerAuthRoutes(
    fastify,
    [
      ...healthRoutes(options.dependencies),
      ...jwksRoutes(options.dependencies),
      ...(options.documentation === false ? [] : documentationRoutes()),
      ...(options.routes ?? []),
    ],
    guards,
  );

  fastify.register(async (scope) => {
    addMigratedBodyParsers(scope);
    registerAuthRoutes(scope, authFeatureRoutes(options.dependencies), guards);
  });

  if (options.dependencies.proxy) registerProxyRoutes(fastify, options.dependencies.proxy, guards);

  return {
    fastify,
    routes,
    server: fastify.server,
    async listen(port, host) {
      await fastify.listen({ port, host });
      const address = fastify.server.address();
      if (!address || typeof address === "string") {
        throw new Error("Auth server did not expose a TCP address");
      }
      return `http://${host}:${address.port}`;
    },
    async close() {
      await fastify.close();
    },
  };
}
