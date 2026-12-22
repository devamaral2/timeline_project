import {
  ACCESS_KEY_ROUTES,
  accessKeyAllows,
  ADMIN_HEADER,
  CREDENTIAL_HEADER,
  type Credential,
  MCP_BODY_LIMIT_BYTES,
  MCP_PATH,
  RUN_HEADER,
} from "@repo/contracts/access-key";
import { COMPUTER_SCREEN_PATH } from "@repo/contracts/computer-screen";
import { DEVICE_PERMISSIONS_HEADER } from "@repo/contracts/device-key";
import { ACCESS_MODE_HEADER, SHARED_ACCESS_MODE, SHARE_TOKEN_HEADER } from "@repo/contracts/share-link";
import { SCREEN_CREDENTIAL_HEADER } from "@repo/runtime/screen-token";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AuthorizationService } from "../auth-core/security/authorization.service";
import { authenticateBearer, type HeaderCarrier } from "../auth-core/security/access-token-authentication";
import type { DeviceKeyAuthenticator } from "../auth-core/security/device-key-authentication";
import { authenticateDeviceKey } from "../auth-core/security/device-key-authentication";
import { authenticateRunToken, looksLikeRunToken } from "../auth-core/security/run-token-authentication";
import type { SigningKeyService } from "../auth-core/security/signing-key.service";
import { SECURITY_POLICY } from "../config/security-policy";
import type { Clock } from "../common/clock";
import type { RuntimeEnv } from "../config/env";
import { type DeviceKeyIdentity, permissionAllowsPath } from "../domain/device-keys/device-key";
import { forwardToApi, forwardToMcp } from "../http/api-proxy/api-gateway.forward";
import { gatewayUrlOf } from "../http/api-proxy/gateway-path";
import { policiesFor, sharedReadResourceFor } from "../http/api-proxy/gateway-policy";
import { AccessDeniedError, AuthenticationFailedError } from "../common/errors";
import type { ResolveShareLinkUseCase } from "../features/share-link/usecases/share-link.usecases";
import { looksLikeAccessKey } from "../domain/access-keys/access-key";
import type { AuthenticateAccessKeyUseCase } from "../features/access-keys/usecases/access-keys.usecases";
import type { AuthRoute } from "./routes";

/**
 * O que o proxy precisa do composition root: a configuração do upstream, o
 * serviço de autorização, a chave que valida o bearer e o autenticador da
 * chave de dispositivo. Nada aqui conhece Nest.
 */
export interface ApiProxyDependencies {
  readonly env: Pick<RuntimeEnv, "apiServiceUrl" | "mcpServiceUrl" | "internalServiceKey" | "issuer" | "audience">;
  readonly authorization: Pick<AuthorizationService, "execute" | "executeAccessKey" | "executeSharedRead" | "requireActiveUser">;
  readonly accessKeys: Pick<AuthenticateAccessKeyUseCase, "execute">;
  readonly shareLinks: Pick<ResolveShareLinkUseCase, "execute">;
  readonly signingKeyService: Pick<SigningKeyService, "publicKeyFor">;
  readonly deviceKeyAuthenticator: DeviceKeyAuthenticator;
  /** A credencial da tela do computador da pessoa (ADR 0065), que so a sessao dela leva. */
  readonly screenCredential: (userId: string) => Promise<string>;
  /** O relogio com que o token por execucao e conferido; sem ele, o do processo. */
  readonly clock?: Pick<Clock, "now">;
}

/** A porta do serviço local de transcrição, só para a chave de dispositivo; vence o proxy geral de `/api/*`. */
export const DEVICE_PROXY_PATH = "/api/transcription-worker/*";
/** A porta do relato de deploy do pipeline local, com o teto de corpo próprio. */
export const DEPLOY_REPORT_PROXY_PATH = "/api/deploy-report/*";
/** O pedaço de log da etapa do deploy: o teto de corpo é maior que o do instantâneo (bytes ESC viram 6 em JSON). */
export const DEPLOY_LOG_PROXY_PATH = "/api/deploy-report/runs/:runId/steps/:stepId/log";
/** O relato do chat local do desktop (ADR 0032): sessão do usuário, com o teto de corpo próprio; vence o proxy geral. */
export const LOCAL_CHAT_REPORT_PROXY_PATH = "/api/requests/local/:sessionId";
/** A porta da Leitura diária, com o teto maior que o das rotas comuns. */
export const DAILY_READING_PROXY_PATH = "/api/tasks/daily-reading";
/** A porta da entrega do serviço local de transcrição. */
export const DELIVERY_PROXY_PATH = "/api/transcription-worker/deliver";
/** O proxy geral das operações de sessão. */
export const API_PROXY_PATH = "/api/*";

const firstHeader = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

const headerCarrier = (request: FastifyRequest): HeaderCarrier => ({
  header: (name) => firstHeader(request.headers[name.toLowerCase()]),
});

/** O `userId` do corpo só vira alvo do recurso `agent`, como no contrato atual. */
function targetUserIdOf(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const value = (body as { userId?: unknown }).userId;
  return typeof value === "string" && value.length >= 1 && value.length <= 128 ? value : undefined;
}

type ProxyHandler = AuthRoute["handler"];

const credential = (value: Credential): Record<string, string> => ({ [CREDENTIAL_HEADER]: value });

const bearerOf = (request: FastifyRequest): string | undefined =>
  /^Bearer ([^\s]+)$/.exec(firstHeader(request.headers.authorization) ?? "")?.[1];

/** A chave de acesso apresentada no `Authorization`, ou `undefined` quando a credencial e outra. */
function accessKeyOf(request: FastifyRequest): string | undefined {
  const token = bearerOf(request);
  return token && looksLikeAccessKey(token) ? token : undefined;
}

/** O token por execucao apresentado no `Authorization`, ou `undefined` quando a credencial e outra. */
function runTokenOf(request: FastifyRequest): string | undefined {
  const token = bearerOf(request);
  return token && looksLikeRunToken(token) ? token : undefined;
}

const verifiedRun = (deps: ApiProxyDependencies, token: string) =>
  authenticateRunToken(token, { keys: deps.signingKeyService, now: deps.clock?.now().getTime() });

/**
 * O que uma credencial que age por uma pessoa (chave de acesso ou token por execucao) alcanca: a lista fechada de rotas, no
 * caminho que a API vai receber (`gatewayUrlOf`), e depois o papel da pessoa. O `userId` do corpo nao e lido.
 */
async function authorizeOwnRoute(deps: ApiProxyDependencies, userId: string, request: FastifyRequest): Promise<void> {
  const { pathname } = gatewayUrlOf(request.url, deps.env.apiServiceUrl);
  if (!accessKeyAllows(request.method, pathname)) throw new AccessDeniedError("this credential does not open this route");
  for (const policy of policiesFor(request.method, pathname)) {
    await deps.authorization.executeAccessKey({ userId, ...policy });
  }
}

/**
 * A chave de acesso (ADR 0060), em qualquer porta do proxy: confere a chave e depois o alcance dela. Ela age sempre como a dona.
 */
async function accessKeyForward(
  deps: ApiProxyDependencies,
  key: string,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const identity = await deps.accessKeys.execute(key, request.authContext);
  await authorizeOwnRoute(deps, identity.userId, request);

  await forwardToApi(deps.env, request, reply, {
    "x-auth-user-id": identity.userId,
    ...credential("access-key"),
  });
}

/**
 * O token por execucao (ADR 0061), com o mesmo alcance da chave de acesso. A execucao que a API registra e a do token (o
 * `x-braid-run-id` do cliente e sempre descartado), e toda escrita leva a chave de idempotencia dessa execucao: a de outra, ou
 * nenhuma, e recusada.
 */
async function runTokenForward(
  deps: ApiProxyDependencies,
  token: string,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const run = await verifiedRun(deps, token);
  await authorizeOwnRoute(deps, run.userId, request);
  if (request.method !== "GET" && !firstHeader(request.headers["idempotency-key"])?.startsWith(`${run.runId}:`)) {
    throw new AccessDeniedError("the idempotency key does not belong to the run of the token");
  }

  await forwardToApi(deps.env, request, reply, {
    "x-auth-user-id": run.userId,
    [RUN_HEADER]: run.runId,
    ...credential("run-token"),
  });
}

/**
 * O MCP do app atras do auth (ADR 0060): so a chave de acesso e o token por execucao com destino ao MCP entram, conferidos a
 * cada pedido, inclusive se a pessoa segue ativa. Sessao, link da agenda e chave de dispositivo sao 401. As rotas e o papel sao
 * conferidos quando o MCP chama a API de volta, por este mesmo proxy, com a mesma credencial.
 */
const mcpForward = (deps: ApiProxyDependencies): ProxyHandler =>
  async (request: FastifyRequest, reply: FastifyReply) => {
    gatewayUrlOf(request.url, deps.env.mcpServiceUrl);
    const accessKey = accessKeyOf(request);
    const runToken = runTokenOf(request);
    if (accessKey) await deps.accessKeys.execute(accessKey, request.authContext);
    else if (runToken) await deps.authorization.requireActiveUser((await verifiedRun(deps, runToken)).userId);
    else throw new AuthenticationFailedError("the MCP only takes an access key or a run token");
    await forwardToMcp(deps.env, request, reply);
  };

/**
 * O visitante com o link da agenda: so leitura, so da lista fechada e com a identidade do dono marcada como visitante.
 * O caminho conferido e o mesmo que `forwardToApi` encaminha (`gatewayUrlOf`).
 */
async function sharedForward(
  deps: ApiProxyDependencies,
  token: string,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const { pathname } = gatewayUrlOf(request.url, deps.env.apiServiceUrl);
  const owner = await deps.shareLinks.execute(token);
  const resource = sharedReadResourceFor(request.method, pathname);
  if (!resource) throw new AccessDeniedError("shared link only reads the agenda");
  await deps.authorization.executeSharedRead({ userId: owner.userId, resource });

  await forwardToApi(deps.env, request, reply, {
    "x-auth-user-id": owner.userId,
    [ACCESS_MODE_HEADER]: SHARED_ACCESS_MODE,
    ...credential("share-link"),
  });
}

const bearerForward = (deps: ApiProxyDependencies): ProxyHandler =>
  async (request: FastifyRequest, reply: FastifyReply) => {
    // O caminho e conferido antes de qualquer credencial: um pedido que o `URL` normalizaria diferente nao chega a politica.
    const { pathname } = gatewayUrlOf(request.url, deps.env.apiServiceUrl);
    // O link so entra sem `Authorization`: um bearer vencido continua 401, para o cliente renovar a sessao em vez
    // de cair calado na leitura de visitante.
    const shareToken = firstHeader(request.headers[SHARE_TOKEN_HEADER]);
    if (shareToken && request.headers.authorization === undefined) {
      await sharedForward(deps, shareToken, request, reply);
      return;
    }

    const accessKey = accessKeyOf(request);
    if (accessKey) {
      await accessKeyForward(deps, accessKey, request, reply);
      return;
    }

    const runToken = runTokenOf(request);
    if (runToken) {
      await runTokenForward(deps, runToken, request, reply);
      return;
    }

    const actor = await authenticateBearer(headerCarrier(request), {
      keys: deps.signingKeyService,
      issuer: deps.env.issuer,
      audience: deps.env.audience,
    });
    let admin = false;
    for (const policy of policiesFor(request.method, pathname)) {
      ({ admin } = await deps.authorization.execute({
        userId: actor.userId,
        sessionId: actor.sessionId,
        resource: policy.resource,
        action: policy.action,
        targetUserId: policy.resource === "agent" ? targetUserIdOf(request.body) : undefined,
      }));
    }

    // `GET /api/computer/screen` diz como a tela esta, perguntando ao box: a API leva a credencial que o auth assina aqui.
    const asksScreen = request.method === "GET" && pathname === COMPUTER_SCREEN_PATH;

    await forwardToApi(deps.env, request, reply, {
      "x-auth-user-id": actor.userId,
      ...(asksScreen ? { [SCREEN_CREDENTIAL_HEADER]: await deps.screenCredential(actor.userId) } : {}),
      "x-auth-session-id": actor.sessionId,
      // So a sessao leva o papel: as outras credenciais sao sempre pessoa comum para a API.
      ...(admin ? { [ADMIN_HEADER]: "true" } : {}),
      ...credential("session"),
    });
  };

const deviceForward = (deps: ApiProxyDependencies): ProxyHandler =>
  async (request: FastifyRequest, reply: FastifyReply) => {
    const { pathname } = gatewayUrlOf(request.url, deps.env.apiServiceUrl);
    const accessKey = accessKeyOf(request);
    if (accessKey) {
      await accessKeyForward(deps, accessKey, request, reply);
      return;
    }

    const key: DeviceKeyIdentity = await authenticateDeviceKey(headerCarrier(request), deps.deviceKeyAuthenticator);
    // A chave vale só no prefixo da permissão dela, conferido no caminho que a API vai receber.
    if (!permissionAllowsPath(key.permission, pathname)) {
      throw new AccessDeniedError("device key does not open this route");
    }
    await forwardToApi(deps.env, request, reply, {
      "x-auth-user-id": key.userId,
      [DEVICE_PERMISSIONS_HEADER]: key.permission,
      "x-auth-device-key-id": key.keyId,
      ...credential("device-key"),
    });
  };

/**
 * As escritas que as ferramentas do MCP fazem, com o teto do MCP: o que coube na ida ao `/mcp` cabe na volta a API, e a
 * sessao edita depois o que o agente escreveu. O Fastify le o corpo antes de autenticar, entao o teto e da rota, qualquer que
 * seja a credencial. Uma rota nova na lista da chave de acesso ganha o mesmo teto.
 */
const toolWriteRoutes = (handler: ProxyHandler): AuthRoute[] =>
  ACCESS_KEY_ROUTES.flatMap(({ method, path }) => (method === "GET" ? [] : [{ method, path, bodyLimit: MCP_BODY_LIMIT_BYTES, handler }]));

/**
 * As rotas do proxy declaradas para o Fastify. A ordem reflete a precedência do
 * contrato: as rotas estáticas de limite especial vêm antes dos wildcards, e a
 * porta da chave de dispositivo existe separada da porta da sessão.
 */
export function apiProxyRoutes(deps: ApiProxyDependencies): AuthRoute[] {
  const bearer = bearerForward(deps);
  const device = deviceForward(deps);
  return [
    {
      method: "ALL",
      path: MCP_PATH,
      bodyLimit: MCP_BODY_LIMIT_BYTES,
      handler: mcpForward(deps),
    },
    {
      method: "ALL",
      path: DAILY_READING_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxLargeRequestBodyBytes,
      handler: bearer,
    },
    {
      method: "ALL",
      path: LOCAL_CHAT_REPORT_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxLocalChatReportBodyBytes,
      handler: bearer,
    },
    {
      method: "ALL",
      path: DELIVERY_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxDeliveryBodyBytes,
      handler: device,
    },
    {
      method: "ALL",
      path: DEPLOY_LOG_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxDeployLogBodyBytes,
      handler: device,
    },
    {
      method: "ALL",
      path: DEPLOY_REPORT_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxDeployReportBodyBytes,
      handler: device,
    },
    {
      method: "ALL",
      path: DEVICE_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxRequestBodyBytes,
      handler: device,
    },
    ...toolWriteRoutes(bearer),
    {
      method: "ALL",
      path: API_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxRequestBodyBytes,
      handler: bearer,
    },
  ];
}
