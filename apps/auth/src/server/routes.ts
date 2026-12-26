import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthGuards } from "./guards";

/** Como a operação autentica quem chama. */
export type AuthRouteAuthentication = "bearer" | "bearer-super-admin";

export type AuthHttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS";

/**
 * `ALL` é o `@All` do proxy: a operação existe em qualquer método comum. O
 * `HEAD` não entra na lista porque o Fastify o deriva de `GET`.
 */
export type AuthRouteMethod = AuthHttpMethod | "ALL" | readonly AuthHttpMethod[];

const ALL_METHODS: readonly AuthHttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

/** Uma operação HTTP do Auth declarada sem decorators. */
export interface AuthRoute {
  readonly method: AuthRouteMethod;
  readonly path: string;
  /** Status de sucesso declarado; quando omitido, o Fastify responde 200. */
  readonly status?: number;
  /**
   * Teto do corpo desta operação. O Fastify aplica o limite durante o parser
   * da rota, que só roda depois de quem chama ter sido conferido.
   */
  readonly bodyLimit?: number;
  /** Política de autenticação: bearer de sessão ou bearer + superadministrador. */
  readonly authentication?: AuthRouteAuthentication;
  /**
   * A conferência de quem chama nas rotas que não usam a sessão dos guards (o proxy). Como eles, roda no `onRequest`:
   * quem não se identificou é recusado antes de o corpo ser lido.
   */
  readonly identify?: (request: FastifyRequest) => Promise<void>;
  readonly handler: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => unknown | Promise<unknown>;
}

function onRequestOf(route: AuthRoute, guards: AuthGuards): ((request: FastifyRequest) => Promise<void>)[] | undefined {
  if (route.authentication === "bearer") return [guards.bearer];
  if (route.authentication === "bearer-super-admin") return [guards.bearer, guards.superAdmin];
  return route.identify ? [route.identify] : undefined;
}

/**
 * O registrador mínimo entre as declarações de rota e o Fastify. Ele não tem
 * plugins, lifecycle ou regra de negócio: só converte método, caminho, status,
 * limite de corpo, política de autenticação e handler para `fastify.route`.
 */
export function registerAuthRoutes(
  fastify: FastifyInstance,
  routes: readonly AuthRoute[],
  guards: AuthGuards,
): void {
  for (const route of routes) {
    const method = route.method === "ALL"
      ? [...ALL_METHODS]
      : typeof route.method === "string" ? route.method : [...route.method];
    const onRequest = onRequestOf(route, guards);
    fastify.route({
      method,
      url: route.path,
      bodyLimit: route.bodyLimit,
      ...(onRequest ? { onRequest } : {}),
      handler: async (request, reply) => {
        if (route.status !== undefined) reply.code(route.status);
        const result = await route.handler(request, reply);
        if (reply.sent) return reply;
        return result === undefined ? reply.send() : reply.send(result);
      },
    });
  }
}
