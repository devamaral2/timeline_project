import { ACCESS_KEY_OWNER_PATH } from "@repo/runtime/machine-owner";
import { RUN_TOKEN_DESTINATIONS } from "@repo/runtime/auth-run-token";
import { ROLES } from "@repo/runtime/auth-run-token";
import Fastify, { type FastifyRequest } from "fastify";
import { ulid } from "ulid";
import { z } from "zod";
import type { WorkerCredentialVerifier } from "../auth-core/security/worker-credential";
import type { AuthLogger } from "../common/logger";
import { resolveRequestContext } from "../common/request-context";
import { looksLikeAccessKey } from "../domain/access-keys/access-key";
import type { AuthenticateAccessKeyUseCase } from "../features/access-keys/usecases/access-keys.usecases";
import type { RunRevocations } from "../features/run-token/run-revocations";
import { RunTokenRefusedError, type IssueRunTokenUseCase } from "../features/run-token/usecases/issue-run-token.usecase";
import { SECURITY_POLICY } from "../config/security-policy";
import { toAuthErrorResponse } from "../http/auth-error-response";
import { collectRoutes } from "./auth-server";
import { type ComputerSource, useComputer } from "../features/computer-power/computer-power";

/**
 * A porta interna do auth (ADR 0061 e ADR 0069): o que so os servicos da instalacao chamam, num servidor separado do publico. Nada
 * daqui existe na porta publica, e nenhum Ingress a aponta. Em desenvolvimento escuta so na maquina local e atende quem chama por um
 * nome dela; em producao escuta no Service interno `auth-internal` e exige a credencial de conta de servico do worker.
 */
export const RUN_TOKEN_PATH = "/internal/run-tokens";
/** O worker avisa que a execucao parou, e o token dela deixa de valer (ADR 0087). */
export const RUN_TOKEN_REVOKE_PATH = "/internal/run-tokens/revoke";
/** O worker pede o computador da pessoa de uma execucao, renova o uso e o encerra (ADR 0064). */
export const COMPUTER_LEASE_PATH = "/internal/computers/uses";
export const COMPUTER_RELEASE_PATH = "/internal/computers/uses/release";
/** O worker pergunta se a pessoa e administradora antes de usar a chave do app fora do modelo gratis (#492). */
export const ADMIN_CHECK_PATH = "/internal/admin";

export const INTERNAL_HOST = "127.0.0.1";
/** Em producao o Service interno do cluster precisa alcancar o listener. */
export const INTERNAL_SERVICE_HOST = "0.0.0.0";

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
const runRevocationRequest = z.strictObject({ userId: id, runId: id, resumable: z.boolean() });

/** So a chave de acesso (`bak_`): a sessao e a chave de dispositivo nao tem dono para perguntar aqui. */
const accessKeyOwnerRequest = z.strictObject({ key: z.string().min(1).max(256).refine(looksLikeAccessKey) });
const adminCheckRequest = z.strictObject({ userId: id });
const computerUseRequest = z.strictObject({ userId: id, useId: id, retry: z.boolean().optional() });
const computerReleaseRequest = z.strictObject({ userId: id, useId: id });

export interface AuthInternalServerDependencies {
  /** O ciclo de vida do computador de cada pessoa; sem ele o pedido responde `unmanaged`. */
  readonly computers?: ComputerSource;
  readonly issueRunToken: Pick<IssueRunTokenUseCase, "execute">;
  readonly runRevocations: Pick<RunRevocations, "revoke">;
  /** De quem e uma chave de acesso (ADR 0037); sem ele a pergunta nao existe. */
  readonly accessKeys?: Pick<AuthenticateAccessKeyUseCase, "execute">;
  /** O papel de administrador pelo que o banco diz agora (#492); sem ele, ninguem e administrador. */
  readonly isAdmin?: (userId: string) => Promise<boolean>;
  readonly logger: AuthLogger;
  /** Em producao, confere a credencial do worker (ADR 0069); sem ela, vale o chamador local de desenvolvimento. */
  readonly workerCredential?: WorkerCredentialVerifier;
}

export interface AuthInternalServer {
  /** O registro real das rotas desta porta, `METODO /caminho`. */
  readonly routes: readonly string[];
  listen(port: number): Promise<string>;
  close(): Promise<void>;
}

export function createAuthInternalServer(dependencies: AuthInternalServerDependencies): AuthInternalServer {
  const fastify = Fastify({ logger: false, bodyLimit: 4 * 1024, requestTimeout: SECURITY_POLICY.requestReceiveTimeoutMs });
  const routes = collectRoutes(fastify);
  // So JSON: um `text/plain` de uma pagina aberta no navegador (que dispensa o preflight) nao chega a rota.
  fastify.removeContentTypeParser("text/plain");

  fastify.addHook("onRequest", async (request: FastifyRequest, reply) => {
    // Daqui sai credencial: nada se guarda, na resposta boa e na recusa.
    reply.header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff");
    const verifier = dependencies.workerCredential;
    if (!verifier) {
      if (!isLocalCaller({ remoteAddress: request.socket.remoteAddress, host: request.headers.host })) {
        return reply.code(403).send();
      }
      return;
    }
    const header = request.headers.authorization;
    const credential = typeof header === "string" && header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
    if (!credential) return reply.code(401).send();
    let accepted = false;
    try {
      accepted = await verifier.verify(credential);
    } catch {
      // O JWKS do Kubernetes nao respondeu: falha passageira, distinta de uma credencial invalida.
      return reply.code(503).send({ code: "verifier_unavailable" });
    }
    if (!accepted) return reply.code(401).send();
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
    try {
      return await dependencies.issueRunToken.execute(body.data);
    } catch (error) {
      // O motivo proprio, distinto de uma falha passageira: o worker nao tenta de novo.
      if (error instanceof RunTokenRefusedError) return reply.code(403).send({ code: "user_inactive" });
      throw error;
    }
  });

  fastify.post(RUN_TOKEN_REVOKE_PATH, async (request, reply) => {
    const body = runRevocationRequest.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ code: "invalid_request" });
    await dependencies.runRevocations.revoke(body.data);
    return reply.code(204).send();
  });

  // So o papel, nada da conta: a duvida (pessoa que nao existe, sem fonte do papel) e "nao".
  fastify.post(ADMIN_CHECK_PATH, async (request, reply) => {
    const body = adminCheckRequest.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ code: "invalid_request" });
    return { admin: (await dependencies.isAdmin?.(body.data.userId)) === true };
  });

  // De quem e a chave: so o id, e so se ela vale agora (nao revogada, nao vencida, conta ativa). A chave nunca volta na resposta.
  if (dependencies.accessKeys) {
    const accessKeys = dependencies.accessKeys;
    fastify.post(ACCESS_KEY_OWNER_PATH, async (request, reply) => {
      const body = accessKeyOwnerRequest.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ code: "invalid_request" });
        const identity = await accessKeys.execute(body.data.key, resolveRequestContext({ ipAddress: request.ip }));
      return { userId: identity.userId };
    });
  }

  const computers: ComputerSource = dependencies.computers ?? (() => undefined);
  fastify.post(COMPUTER_LEASE_PATH, async (request, reply) => {
    const body = computerUseRequest.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ code: "invalid_request" });
    return useComputer(computers, { ...body.data, kind: "run" });
  });
  fastify.post(COMPUTER_RELEASE_PATH, async (request, reply) => {
    const body = computerReleaseRequest.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ code: "invalid_request" });
    await computers()?.release(body.data.userId, body.data.useId);
    return reply.code(204).send();
  });

  return {
    routes,
    async listen(port) {
      const host = dependencies.workerCredential ? INTERNAL_SERVICE_HOST : INTERNAL_HOST;
      await fastify.listen({ port, host });
      const address = fastify.server.address();
      if (!address || typeof address === "string") throw new Error("Auth internal server did not expose a TCP address");
      return `http://${host}:${address.port}`;
    },
    async close() {
      await fastify.close();
    },
  };
}
