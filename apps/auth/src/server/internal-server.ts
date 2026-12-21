import { RUN_TOKEN_DESTINATIONS } from "@repo/runtime/auth-run-token";
import { ROLES } from "@repo/runtime/run-token";
import Fastify, { type FastifyRequest } from "fastify";
import { ulid } from "ulid";
import { z } from "zod";
import type { AuthLogger } from "../common/logger";
import { RunTokenRefusedError, type IssueRunTokenUseCase } from "../features/run-token/usecases/issue-run-token.usecase";
import { toAuthErrorResponse } from "../http/auth-error-response";

/**
 * A porta interna do auth (ADR 0061): o que so os servicos da instalacao chamam, num servidor separado do publico. Nada daqui
 * existe na porta publica, e nenhum Ingress nem Service a aponta. Enquanto o worker nao tem uma identidade (ticket 8/9), ela so
 * sobe fora de producao, so escuta na maquina local e so atende quem chama por um nome dela.
 */
export const RUN_TOKEN_PATH = "/internal/run-tokens";

export const INTERNAL_HOST = "127.0.0.1";

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Quem pode pedir um token sem credencial: a propria maquina, pelo nome dela. O `Host` barra um nome de fora que resolva para
 * 127.0.0.1 (DNS rebinding) e um proxy local que repasse o pedido com o nome publico.
 */
export function isLocalCaller(request: { remoteAddress?: string; host?: string }): boolean {
  const name = request.host?.replace(/:\d+$/, "");
  return LOOPBACK_ADDRESSES.has(request.remoteAddress ?? "") && LOOPBACK_NAMES.has(name ?? "");
}

const id = z.string().min(1).max(128);
const runTokenRequest = z.strictObject({
  userId: id,
  runId: id,
  projectId: id.nullable(),
  role: z.enum(ROLES),
  destination: z.enum(RUN_TOKEN_DESTINATIONS),
});

export interface AuthInternalServerDependencies {
  readonly issueRunToken: Pick<IssueRunTokenUseCase, "execute">;
  readonly logger: AuthLogger;
}

export interface AuthInternalServer {
  listen(port: number): Promise<string>;
  close(): Promise<void>;
}

export function createAuthInternalServer(dependencies: AuthInternalServerDependencies): AuthInternalServer {
  const fastify = Fastify({ logger: false, bodyLimit: 4 * 1024 });
  // So JSON: um `text/plain` de uma pagina aberta no navegador (que dispensa o preflight) nao chega a rota.
  fastify.removeContentTypeParser("text/plain");

  fastify.addHook("onRequest", async (request: FastifyRequest, reply) => {
    if (!isLocalCaller({ remoteAddress: request.socket.remoteAddress, host: request.headers.host })) {
      return reply.code(403).send();
    }
  });

  fastify.setErrorHandler((error: { statusCode?: number }, _request, reply) => {
    const mapped = toAuthErrorResponse(error, { correlationId: ulid(), logger: dependencies.logger, status: error.statusCode });
    for (const [name, value] of Object.entries(mapped.headers)) reply.header(name, value);
    reply.code(mapped.status);
    return mapped.body === undefined ? reply.send() : reply.send(mapped.body);
  });
  fastify.setNotFoundHandler((_request, reply) => reply.code(404).send({ code: "not_found" }));

  fastify.post(RUN_TOKEN_PATH, async (request, reply) => {
    const body = runTokenRequest.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ code: "invalid_request" });
    reply.header("Cache-Control", "no-store");
    try {
      return await dependencies.issueRunToken.execute(body.data);
    } catch (error) {
      // O motivo proprio, distinto de uma falha passageira: o worker nao tenta de novo.
      if (error instanceof RunTokenRefusedError) return reply.code(403).send({ code: "user_inactive" });
      throw error;
    }
  });

  return {
    async listen(port) {
      await fastify.listen({ port, host: INTERNAL_HOST });
      const address = fastify.server.address();
      if (!address || typeof address === "string") throw new Error("Auth internal server did not expose a TCP address");
      return `http://${INTERNAL_HOST}:${address.port}`;
    },
    async close() {
      await fastify.close();
    },
  };
}
