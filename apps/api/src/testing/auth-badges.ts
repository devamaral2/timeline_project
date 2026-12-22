import { generateKeyPairSync, sign } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Credential } from "@repo/contracts/access-key";
import { AUTH_BADGE_TYPE, type AuthPublicKeys, BADGE_HEADER, BADGE_TTL_SECONDS, type BadgeAudience } from "@repo/runtime/auth-badge";
import type { FastifyInstance } from "fastify";
import type { IdempotencyStore } from "@repo/domain";
import type { ApiDeclaredRoute } from "../http/api-route";
import { registerApiRoutes as registerRoutes, type RegisterApiRoutesOptions } from "../server/route-registrar";

/**
 * O que os testes da API usam no lugar do auth (ADR 0070): um par de chaves de teste, o assinador do cracha e um `inject` que assina o
 * cracha de cada pedido. A API de verdade so conhece o cracha; o que aqui descreve a pessoa de um pedido de teste (`as`) e so a
 * entrada do assinador, e nunca chega a API. Os testes de cracha forjado, vencido, de outra audiencia, de outro pedido ou sem cracha
 * usam `inject` cru e `badgeFor`, sem passar pelo `as`.
 */

const KID = "test-badge-key";
const pair = generateKeyPairSync("ed25519");

/** As chaves publicas do auth de mentira, na porta que a API le o JWKS. */
export const testAuthKeys: AuthPublicKeys = {
  publicKeyFor: async (kid) => (kid === KID ? pair.publicKey.export({ format: "jwk" }) : null),
};

/** Quem pede, como o auth o diria. */
export interface TestIdentity {
  userId: string;
  /** Padrao: `session`. */
  credential?: Credential;
  sessionId?: string;
  admin?: boolean;
  /** A permissao exclusiva da chave de dispositivo. */
  permission?: string;
  runId?: string;
}

export interface BadgeOptions {
  audience?: BadgeAudience;
  /** Segundos desde a epoca; padrao: agora. */
  issuedAt?: number;
  ttl?: number;
  /** Troca o metodo ou o caminho assinados, para provar que o cracha de outro pedido nao vale. */
  method?: string;
  path?: string;
  /** A chave que assina; padrao: a do auth de teste. */
  privateKey?: typeof pair.privateKey;
  kid?: string;
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** O cracha assinado para um pedido, como o auth o assinaria. */
export function badgeFor(identity: TestIdentity, request: { method: string; url: string }, options: BadgeOptions = {}): string {
  const iat = options.issuedAt ?? Math.floor(Date.now() / 1000);
  const payload = {
    sub: identity.userId,
    crd: identity.credential ?? "session",
    sid: identity.sessionId ?? null,
    adm: identity.admin === true,
    prm: identity.permission ?? null,
    run: identity.runId ?? null,
    mth: options.method ?? request.method,
    pth: options.path ?? request.url,
    aud: options.audience ?? "api",
    iat,
    exp: iat + (options.ttl ?? BADGE_TTL_SECONDS),
    jti: `jti-${Math.random()}`,
  };
  const input = `${part({ alg: "EdDSA", typ: AUTH_BADGE_TYPE, kid: options.kid ?? KID })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), options.privateKey ?? pair.privateKey).toString("base64url")}`;
}

/** O cabecalho de teste que diz quem pede: o `inject` com cracha o troca pelo cracha assinado do pedido. */
const IDENTITY_HEADER = "x-test-identity";

/** A descricao de um pedido de teste; o que nao for uma descricao (cabecalho ausente ou `undefined` virado texto) e pedido sem cracha. */
function parseIdentity(description: string | string[] | undefined): TestIdentity | undefined {
  if (typeof description !== "string") return undefined;
  try {
    return JSON.parse(description) as TestIdentity;
  } catch {
    return undefined;
  }
}

/** A pessoa de um pedido de teste, como `{ headers: as("ana") }`. */
export function as(userId: string, extras: Omit<TestIdentity, "userId"> = {}): Record<string, string> {
  return { [IDENTITY_HEADER]: JSON.stringify({ userId, ...extras } satisfies TestIdentity) };
}

/** Uma administradora, so valida numa sessao. */
export const asAdmin = (userId: string): Record<string, string> => as(userId, { admin: true });

/**
 * Troca o `as(...)` dos cabecalhos pelo cracha assinado do pedido, para quem fala com a API sem o auth de teste no meio: o corpo
 * maior que o limite faz a API responder e fechar antes de ler tudo, e um proxy de mentira no caminho esconderia essa resposta.
 */
export function badgeHeaders(headers: Record<string, string>, request: { method: string; url: string }): Record<string, string> {
  const { [IDENTITY_HEADER]: description, ...rest } = headers;
  const identity = parseIdentity(description);
  return identity ? { ...rest, [BADGE_HEADER]: badgeFor(identity, request) } : rest;
}

type Inject = FastifyInstance["inject"];

function target(options: { url?: string; query?: unknown }): string {
  const url = options.url ?? "/";
  if (options.query === undefined) return url;
  const search = typeof options.query === "string" ? options.query : new URLSearchParams(options.query as Record<string, string>).toString();
  return search ? `${url}${url.includes("?") ? "&" : "?"}${search}` : url;
}

/**
 * Faz do `inject` da instancia um que carimba o cracha: o pedido que traz `as(...)` sai com o cracha assinado para o metodo e o
 * caminho dele; o que nao traz sai sem nada, e a API o recusa.
 */
export function withBadges<T extends FastifyInstance>(app: T): T {
  const original = app.inject.bind(app) as (options?: unknown) => ReturnType<Inject>;
  const stamped = (options?: unknown) => {
    const request = options as { method?: string; url?: string; query?: unknown; headers?: Record<string, string | string[] | undefined> } | string | undefined;
    if (!request || typeof request === "string" || !request.headers?.[IDENTITY_HEADER]) return original(options);
    const { [IDENTITY_HEADER]: description, ...headers } = request.headers;
    const identity = JSON.parse(String(description)) as TestIdentity;
    const method = (request.method ?? "GET").toUpperCase();
    return original({ ...request, headers: { ...headers, [BADGE_HEADER]: badgeFor(identity, { method, url: target(request) }) } });
  };
  (app as { inject: unknown }).inject = stamped;
  return app;
}

/** `registerApiRoutes` com as chaves de teste, e o `inject` da instancia com cracha. */
export function registerApiRoutes(
  app: FastifyInstance,
  routes: readonly ApiDeclaredRoute[],
  options: Omit<RegisterApiRoutesOptions, "authKeys"> & { idempotencyStore: IdempotencyStore; authKeys?: AuthPublicKeys },
): void {
  withBadges(app);
  registerRoutes(app, routes, { ...options, authKeys: options.authKeys ?? testAuthKeys });
}

/**
 * O auth de mentira para os testes que falam com a API por HTTP de verdade: escuta numa porta propria, assina o cracha de cada
 * pedido que traz `as(...)` e o repassa a API (corpo, status, cabecalhos e streams passam como vieram). O pedido sem `as` segue sem
 * cracha, e a API o recusa. O WebSocket segue o mesmo caminho do `upgrade`.
 */
export async function startBadgeProxy(target: string): Promise<{ url: string; close(): Promise<void> }> {
  const { createServer, request: httpRequest } = await import("node:http");
  const upstream = new URL(target);
  const headersFor = (request: IncomingMessage): Record<string, string | string[] | undefined> => {
    const { [IDENTITY_HEADER]: description, ...headers } = request.headers;
    const result: Record<string, string | string[] | undefined> = { ...headers, host: upstream.host };
    const identity = parseIdentity(description);
    if (identity) result[BADGE_HEADER] = badgeFor(identity, { method: request.method ?? "GET", url: request.url ?? "/" });
    return result;
  };
  const server = createServer((request, response) => {
    const forwarded = httpRequest({ hostname: upstream.hostname, port: upstream.port, path: request.url, method: request.method, headers: headersFor(request) }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });
    // O API pode responder e fechar antes de ler o corpo todo (corpo grande demais): so derruba a resposta se ela nem comecou.
    forwarded.on("error", () => {
      if (!response.headersSent) response.destroy();
    });
    response.on("close", () => forwarded.destroy());
    // Resposta dada, o que sobrou do corpo e descartado: sem isso o servidor reinicia a conexao e o cliente nao le a resposta.
    response.on("finish", () => request.resume());
    request.pipe(forwarded);
  });
  server.on("upgrade", (request, socket, head) => {
    const forwarded = httpRequest({ hostname: upstream.hostname, port: upstream.port, path: request.url, method: request.method, headers: headersFor(request) });
    forwarded.on("upgrade", (answer, remote, remoteHead) => {
      const lines = ["HTTP/1.1 101 Switching Protocols", ...Object.entries(answer.headers).flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).map((item) => `${name}: ${item}`))];
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (remoteHead.length > 0) socket.write(remoteHead);
      if (head.length > 0) remote.write(head);
      remote.pipe(socket).pipe(remote);
      socket.once("close", () => remote.destroy());
      remote.once("close", () => socket.destroy());
    });
    forwarded.on("response", () => socket.destroy());
    forwarded.on("error", () => socket.destroy());
    socket.on("error", () => forwarded.destroy());
    forwarded.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
