import {
  ACCESS_KEY_ROUTES,
  accessKeyAllows,
  MCP_BODY_LIMIT_BYTES,
  MCP_PATH,
} from "@repo/contracts/access-key";
import { COMPUTER_SCREEN_PATH } from "@repo/contracts/computer-screen";
import { LOCAL_MODELS_ROUTE_PREFIX } from "@repo/contracts/device-key";
import { SHARE_TOKEN_HEADER } from "@repo/contracts/share-link";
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
import type { AuthLogger } from "../common/logger";
import type { RuntimeEnv } from "../config/env";
import { type DeviceKeyIdentity, keyAllowsPath } from "../domain/device-keys/device-key";
import type { BadgeIdentity, BadgeSigner } from "../features/gateway-badge/issue-badge.usecase";
import { forwardToApi, forwardToMcp } from "../http/api-proxy/api-gateway.forward";
import { gatewayUrlOf } from "../http/api-proxy/gateway-path";
import { policiesFor, sharedReadResourceFor } from "../http/api-proxy/gateway-policy";
import { AccessDeniedError, AuthenticationFailedError } from "../common/errors";
import type { RunRevocations } from "../features/run-token/run-revocations";
import type { ManageMachinePairingUseCase } from "../features/machine-pairing/usecases/machine-pairing.usecases";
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
  readonly env: Pick<RuntimeEnv, "apiServiceUrl" | "mcpServiceUrl" | "issuer" | "audience">;
  readonly authorization: Pick<AuthorizationService, "execute" | "executeAccessKey" | "executeSharedRead" | "requireActiveUser">;
  readonly accessKeys: Pick<AuthenticateAccessKeyUseCase, "execute">;
  readonly shareLinks: Pick<ResolveShareLinkUseCase, "execute">;
  readonly signingKeyService: Pick<SigningKeyService, "publicKeyFor">;
  readonly deviceKeyAuthenticator: DeviceKeyAuthenticator;
  /** Tira a entrada do programa dos modelos quando a pessoa remove o computador (ADR 0100). */
  readonly machinePairing: Pick<ManageMachinePairingUseCase, "revokeMachine">;
  /** As execucoes cujo token nao vale mais (ADR 0087). */
  readonly runRevocations: Pick<RunRevocations, "revoke" | "revokes">;
  readonly logger: Pick<AuthLogger, "error">;
  /** Quem assina o cracha de cada pedido repassado (ADR 0070). */
  readonly badges: BadgeSigner;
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
/** O relato da conversa pelo programa dos modelos, com o mesmo teto do relato do desktop. */
export const LOCAL_MODELS_SESSION_PROXY_PATH = `/${LOCAL_MODELS_ROUTE_PREFIX}/:machineId/sessions/:sessionId`;
/** As rotas do programa dos modelos (ADR 0100), só para a chave presa àquele computador. */
export const LOCAL_MODELS_PROXY_PATH = `/${LOCAL_MODELS_ROUTE_PREFIX}/*`;
/** O computador da pessoa: o relato do app, com o teto próprio, e a remoção, que também tira a entrada do programa. */
export const MACHINE_PROXY_PATH = "/api/ai/machines/:machineId";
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

type ProxyDoor = ReturnType<typeof door>;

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

/** Assinatura, destino, validade e a execucao ainda viva (ADR 0087). */
async function verifiedRun(deps: ApiProxyDependencies, token: string) {
  const run = await authenticateRunToken(token, { keys: deps.signingKeyService, now: deps.clock?.now().getTime() });
  if (await deps.runRevocations.revokes(run)) throw new AuthenticationFailedError("the run of the token has stopped");
  return run;
}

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

/** A chave de acesso (ADR 0060) age sempre como a dona. */
async function accessKeyCaller(deps: ApiProxyDependencies, key: string, request: FastifyRequest): Promise<BadgeIdentity> {
  return { userId: (await deps.accessKeys.execute(key, request.authContext)).userId, credential: "access-key" };
}

/** O token por execucao (ADR 0061). A execucao que a API registra e a do token, que vai no cracha. */
async function runTokenCaller(deps: ApiProxyDependencies, token: string): Promise<BadgeIdentity> {
  const run = await verifiedRun(deps, token);
  return { userId: run.userId, credential: "run-token", runId: run.runId };
}

/**
 * Uma porta do proxy: quem chama e conferido no `onRequest`, uma vez so e antes de o corpo ser lido, e a politica fica para o
 * handler, que ja o tem. `identify` confere primeiro o caminho: um pedido que o `URL` normalizaria diferente e 400.
 */
function door<Caller>(
  identify: (request: FastifyRequest) => Promise<Caller>,
  forward: (caller: Caller, request: FastifyRequest, reply: FastifyReply) => Promise<void>,
): Required<Pick<AuthRoute, "identify" | "handler">> {
  const callers = new WeakMap<FastifyRequest, Caller>();
  return {
    identify: async (request) => {
      callers.set(request, await identify(request));
    },
    handler: (request, reply) => forward(callers.get(request) as Caller, request, reply),
  };
}

/**
 * O MCP do app atras do auth (ADR 0060): so a chave de acesso e o token por execucao com destino ao MCP entram, conferidos a
 * cada pedido, inclusive se a pessoa segue ativa. Sessao, link da agenda e chave de dispositivo sao 401. As rotas e o papel sao
 * conferidos quando o MCP chama a API de volta, por este mesmo proxy, com a mesma credencial.
 */
const mcpDoor = (deps: ApiProxyDependencies) =>
  door(
    async (request) => {
      gatewayUrlOf(request.url, deps.env.mcpServiceUrl);
      const accessKey = accessKeyOf(request);
      if (accessKey) return accessKeyCaller(deps, accessKey, request);
      const runToken = runTokenOf(request);
      if (!runToken) throw new AuthenticationFailedError("the MCP only takes an access key or a run token");
      const identity = await runTokenCaller(deps, runToken);
      await deps.authorization.requireActiveUser(identity.userId);
      return identity;
    },
    async (identity, request, reply) => {
      await recheckRun(deps, identity, request);
      await forwardToMcp(deps.env, deps.badges, request, reply, identity);
    },
  );

/**
 * O repasse a API. O cancelamento que a resposta dela anuncia corta, antes de a pessoa a receber, o token da execucao (ADR 0087):
 * sempre como a pessoa que pediu, entao ninguem corta a de outra.
 */
function forward(deps: ApiProxyDependencies, identity: BadgeIdentity, request: FastifyRequest, reply: FastifyReply, extraHeaders?: Readonly<Record<string, string>>): Promise<void> {
  return forwardToApi(deps.env, deps.badges, request, reply, identity, {
    ...(extraHeaders ? { extraHeaders } : {}),
    async runCancelled(runId) {
      try {
        await deps.runRevocations.revoke({ userId: identity.userId, runId, resumable: false });
      } catch (error) {
        // O cancelamento ja vale na API: a recusa que nao se gravou nao o transforma em erro, e o aviso do worker vem em seguida.
        deps.logger.error({ correlationId: request.authContext.correlationId, status: 200, error: "run_revocation_failed", message: error instanceof Error ? error.message : String(error) });
      }
    },
  });
}

/** A chave de acesso, em qualquer porta que leva a API: o alcance dela e o papel da dona. */
async function accessKeyForward(deps: ApiProxyDependencies, identity: BadgeIdentity, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await authorizeOwnRoute(deps, identity.userId, request);
  await forward(deps, identity, request, reply);
}

/**
 * O token por execucao tem o mesmo alcance da chave de acesso, e toda escrita leva a chave de idempotencia da execucao dele:
 * a de outra, ou nenhuma, e recusada.
 */
async function runTokenForward(deps: ApiProxyDependencies, identity: BadgeIdentity, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await authorizeOwnRoute(deps, identity.userId, request);
  if (request.method !== "GET" && !firstHeader(request.headers["idempotency-key"])?.startsWith(`${identity.runId}:`)) {
    throw new AccessDeniedError("the idempotency key does not belong to the run of the token");
  }
  await recheckRun(deps, identity, request);
  await forward(deps, identity, request, reply);
}

/**
 * Reconferencia logo antes de encaminhar: o corpo pode ter demorado, e a execucao pode ter acabado nesse meio-tempo. O token
 * ja foi conferido no `onRequest`; isto corta a revogacao que chegou enquanto o corpo era lido.
 */
async function recheckRun(deps: ApiProxyDependencies, identity: BadgeIdentity, request: FastifyRequest): Promise<void> {
  if (identity.credential !== "run-token") return;
  const token = runTokenOf(request);
  if (!token) throw new AuthenticationFailedError("the run token is missing");
  await verifiedRun(deps, token);
}

/**
 * O visitante com o link da agenda: so leitura, so da lista fechada e com a identidade do dono marcada como visitante.
 * O caminho conferido e o mesmo que `forwardToApi` encaminha (`gatewayUrlOf`).
 */
async function sharedForward(deps: ApiProxyDependencies, identity: BadgeIdentity, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const { pathname } = gatewayUrlOf(request.url, deps.env.apiServiceUrl);
  const resource = sharedReadResourceFor(request.method, pathname);
  if (!resource) throw new AccessDeniedError("shared link only reads the agenda");
  await deps.authorization.executeSharedRead({ userId: identity.userId, resource });
  await forward(deps, identity, request, reply);
}

/** A sessao de uma pessoa: as permissoes dela, por metodo e caminho, e a sessao e a conta conferidas no banco. */
async function sessionForward(deps: ApiProxyDependencies, identity: BadgeIdentity, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const { pathname } = gatewayUrlOf(request.url, deps.env.apiServiceUrl);
  const sessionId = identity.sessionId as string;
  let admin = false;
  for (const policy of policiesFor(request.method, pathname)) {
    ({ admin } = await deps.authorization.execute({
      userId: identity.userId,
      sessionId,
      resource: policy.resource,
      action: policy.action,
      targetUserId: policy.resource === "agent" ? targetUserIdOf(request.body) : undefined,
    }));
  }

  // Remover o computador e tambem tirar a entrada do programa dele: com a chave viva, o proximo relato o traria de volta.
  const removed = request.method === "DELETE" ? /^\/api\/ai\/machines\/([^/]+)$/.exec(pathname)?.[1] : undefined;
  // A API decodifica o segmento uma vez; o caminho ja passou por `gatewayUrlOf`, entao decodificar nao lanca.
  if (removed) await deps.machinePairing.revokeMachine(identity.userId, decodeURIComponent(removed), request.authContext);

  // `GET /api/computer/screen` diz como a tela esta, perguntando ao box: a API leva a credencial que o auth assina aqui.
  const asksScreen = request.method === "GET" && pathname === COMPUTER_SCREEN_PATH;

  await forward(
    deps,
    // So a sessao leva o papel: as outras credenciais sao sempre pessoa comum para a API.
    { ...identity, admin },
    request,
    reply,
    asksScreen ? { [SCREEN_CREDENTIAL_HEADER]: await deps.screenCredential(identity.userId) } : {},
  );
}

/** A porta das operacoes de sessao, que tambem atende a chave de acesso, o token por execucao e o link da agenda. */
const bearerDoor = (deps: ApiProxyDependencies) => {
  const forwards = {
    "access-key": accessKeyForward,
    "run-token": runTokenForward,
    "share-link": sharedForward,
    session: sessionForward,
  } as const;
  return door(
    async (request): Promise<BadgeIdentity> => {
      gatewayUrlOf(request.url, deps.env.apiServiceUrl);
      // O link so entra sem `Authorization`: um bearer vencido continua 401, para o cliente renovar a sessao em vez
      // de cair calado na leitura de visitante.
      const shareToken = firstHeader(request.headers[SHARE_TOKEN_HEADER]);
      if (shareToken && request.headers.authorization === undefined) {
        return { userId: (await deps.shareLinks.execute(shareToken, request.authContext)).userId, credential: "share-link" };
      }
      const accessKey = accessKeyOf(request);
      if (accessKey) return accessKeyCaller(deps, accessKey, request);
      const runToken = runTokenOf(request);
      if (runToken) return runTokenCaller(deps, runToken);
      const actor = await authenticateBearer(headerCarrier(request), {
        keys: deps.signingKeyService,
        issuer: deps.env.issuer,
        audience: deps.env.audience,
      });
      return { userId: actor.userId, credential: "session", sessionId: actor.sessionId };
    },
    (identity, request, reply) => forwards[identity.credential as keyof typeof forwards](deps, identity, request, reply),
  );
};

const deviceDoor = (deps: ApiProxyDependencies) =>
  door(
    async (request): Promise<BadgeIdentity> => {
      const { pathname } = gatewayUrlOf(request.url, deps.env.apiServiceUrl);
      const accessKey = accessKeyOf(request);
      if (accessKey) return accessKeyCaller(deps, accessKey, request);
      const key: DeviceKeyIdentity = await authenticateDeviceKey(headerCarrier(request), deps.deviceKeyAuthenticator);
      // A chave vale só no prefixo da permissão dela (e do computador dela), conferido no caminho que a API vai receber.
      if (!keyAllowsPath(key, pathname)) throw new AccessDeniedError("device key does not open this route");
      return { userId: key.userId, credential: "device-key", permission: key.permission };
    },
    (identity, request, reply) => (identity.credential === "access-key" ? accessKeyForward : forward)(deps, identity, request, reply),
  );

/**
 * As escritas que as ferramentas do MCP fazem, com o teto do MCP: o que coube na ida ao `/mcp` cabe na volta a API, e a
 * sessao edita depois o que o agente escreveu. O teto e da rota, qualquer que seja a credencial. Uma rota nova na lista da
 * chave de acesso ganha o mesmo teto.
 */
const toolWriteRoutes = (door: ProxyDoor): AuthRoute[] =>
  ACCESS_KEY_ROUTES.flatMap(({ method, path }) => (method === "GET" ? [] : [{ method, path, bodyLimit: MCP_BODY_LIMIT_BYTES, ...door }]));

/**
 * As rotas do proxy declaradas para o Fastify. A ordem reflete a precedência do
 * contrato: as rotas estáticas de limite especial vêm antes dos wildcards, e a
 * porta da chave de dispositivo existe separada da porta da sessão.
 */
export function apiProxyRoutes(deps: ApiProxyDependencies): AuthRoute[] {
  const bearer = bearerDoor(deps);
  const device = deviceDoor(deps);
  return [
    {
      method: "ALL",
      path: MCP_PATH,
      bodyLimit: MCP_BODY_LIMIT_BYTES,
      ...mcpDoor(deps),
    },
    {
      method: "ALL",
      path: DAILY_READING_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxLargeRequestBodyBytes,
      ...bearer,
    },
    {
      method: "ALL",
      path: LOCAL_CHAT_REPORT_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxLocalChatReportBodyBytes,
      ...bearer,
    },
    {
      method: "ALL",
      path: DELIVERY_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxDeliveryBodyBytes,
      ...device,
    },
    {
      method: "ALL",
      path: DEPLOY_LOG_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxDeployLogBodyBytes,
      ...device,
    },
    {
      method: "ALL",
      path: DEPLOY_REPORT_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxDeployReportBodyBytes,
      ...device,
    },
    {
      method: "ALL",
      path: DEVICE_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxRequestBodyBytes,
      ...device,
    },
    {
      method: "ALL",
      path: LOCAL_MODELS_SESSION_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxLocalChatReportBodyBytes,
      ...device,
    },
    {
      method: "ALL",
      path: LOCAL_MODELS_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxMachineReportBodyBytes,
      ...device,
    },
    {
      method: "ALL",
      path: MACHINE_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxMachineReportBodyBytes,
      ...bearer,
    },
    ...toolWriteRoutes(bearer),
    {
      method: "ALL",
      path: API_PROXY_PATH,
      bodyLimit: SECURITY_POLICY.maxRequestBodyBytes,
      ...bearer,
    },
  ];
}
