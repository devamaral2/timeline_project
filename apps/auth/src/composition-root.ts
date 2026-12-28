import type { PwnedPasswordsGateway } from "./auth-core/password/pwned-passwords.gateway";
import { HttpPwnedPasswordsGateway } from "./auth-core/password/http-pwned-passwords.gateway";
import { PreparePassword } from "./auth-core/password/prepare-password";
import { ScryptPasswordHasher } from "./auth-core/password/scrypt-password-hasher";
import type { AuthDatabase } from "./db/client";
import { openAuthDatabase } from "./db/client";
import type { DeviceKeyRepository } from "./auth-core/persistence/postgres-device-key.repository";
import { PostgresDeviceKeyRepository } from "./auth-core/persistence/postgres-device-key.repository";
import { PostgresInviteRepository } from "./auth-core/persistence/postgres-invite.repository";
import { PostgresRbacRepository } from "./auth-core/persistence/postgres-rbac.repository";
import { PostgresSessionRepository } from "./auth-core/persistence/postgres-session.repository";
import { PostgresUserRepository } from "./auth-core/persistence/postgres-user.repository";
import { AuthorizationService } from "./auth-core/security/authorization.service";
import { AccessKeyRepository } from "./auth-core/persistence/access-key.repository";
import { AuthenticateAccessKeyUseCase, ManageAccessKeysUseCase } from "./features/access-keys/usecases/access-keys.usecases";
import { MachinePairingRepository } from "./auth-core/persistence/machine-pairing.repository";
import { ManageMachinePairingUseCase, PairMachineUseCase } from "./features/machine-pairing/usecases/machine-pairing.usecases";
import { ShareLinkRepository } from "./auth-core/persistence/share-link.repository";
import { ManageShareLinkUseCase, ResolveShareLinkUseCase } from "./features/share-link/usecases/share-link.usecases";
import { PostgresSigningKeyRepository } from "./auth-core/security/postgres-signing-key.repository";
import { SigningKeyService } from "./auth-core/security/signing-key.service";
import { Clock, SystemClock } from "./common/clock";
import { ConsoleAuthLogger, type AuthLogger } from "./common/logger";
import { CryptoSecretGenerator, type SecretGenerator } from "./common/secret-generator";
import type { RuntimeEnv } from "./config/env";
import { bindStoredSigningKeys } from "./bootstrap/signing-key-binding";
import { ensureSigningKeyActive } from "./bootstrap/signing-key-startup";
import { AuthenticateDeviceKeyUseCase } from "./features/device-keys/usecases/authenticate-device-key.usecase";
import { SignBoxRequestUseCase } from "./features/user-box/sign-box-request.usecase";
import { RunRevocations } from "./features/run-token/run-revocations";
import { IssueRunTokenUseCase } from "./features/run-token/usecases/issue-run-token.usecase";
import { SECURITY_POLICY } from "./config/security-policy";
import { readFile } from "node:fs/promises";
import { createWorkerCredentialVerifier, type WorkerCredentialVerifier } from "./auth-core/security/worker-credential";
import { createAuthInternalServer, type AuthInternalServer } from "./server/internal-server";
import { LoginWithPasswordUseCase } from "./features/login-with-password/usecases/login-with-password.usecase";
import { LoginCredentialChecker } from "./features/login-with-password/services/login-credential-checker";
import { PostgresRateLimiter } from "./features/login-with-password/services/rate-limit/postgres-rate-limiter";
import { deriveRateLimitKey } from "./features/login-with-password/services/rate-limit/rate-limit-key";
import { PostgresLoginRepository } from "./features/login-with-password/postgres-login.repository";
import { RefreshTokenUseCase } from "./features/refresh-token/usecases/refresh-token.usecase";
import { LogoutUseCase } from "./features/logout/usecases/logout.usecase";
import { LogoutAllUseCase } from "./features/logout-all/usecases/logout-all.usecase";
import { CurrentUserUseCase } from "./features/current-user/usecases/current-user.usecase";
import { InspectInviteUseCase } from "./features/inspect-invite/usecases/inspect-invite.usecase";
import { AcceptInviteUseCase } from "./features/accept-invite/usecases/accept-invite.usecase";
import { CreateInviteUseCase } from "./features/create-invite/usecases/create-invite.usecase";
import { ScreenUpgradeProxy } from "./http/api-proxy/screen-upgrade-proxy";
import { IssueScreenCredentialUseCase } from "./features/computer-screen/issue-screen-credential.usecase";
import { IssueBadgeUseCase } from "./features/gateway-badge/issue-badge.usecase";
import { ScreenTickets } from "./features/computer-screen/screen-tickets";
import { createAuthHttpServer, type AuthHttpServer } from "./server/auth-server";
import { hostFilter } from "./common/public-hosts";
import { HttpBoxControllerClient } from "./features/user-box/box-controller.client";
import { ComputerLifecycle } from "./features/user-box/computer-lifecycle";
import { UserBoxRequestRepository } from "./features/user-box/user-box-requests.repository";
import { UserComputerRepository } from "./features/user-box/user-computers.repository";
import { ComputerUseRepository } from "./features/user-box/computer-uses.repository";
import { keepAwakeWhileOpen } from "./features/computer-power/computer-power";
import type { AuthRoute } from "./server/routes";

/**
 * O grafo explícito do Auth. Configuração, banco, repositórios, segurança e os
 * serviços de runtime nascem aqui, por constructor, uma única vez por processo.
 * Não há container, token de injeção nem reflection nesta montagem.
 */
export interface AuthCore {
  readonly env: RuntimeEnv;
  readonly database: AuthDatabase;
  readonly clock: Clock;
  readonly secrets: SecretGenerator;
  readonly passwordHasher: ScryptPasswordHasher;
  readonly pwnedPasswords: PwnedPasswordsGateway;
  readonly preparePassword: PreparePassword;
  readonly deviceKeyRepository: DeviceKeyRepository;
  readonly authenticateDeviceKey: AuthenticateDeviceKeyUseCase;
  readonly inviteRepository: PostgresInviteRepository;
  readonly rbacRepository: PostgresRbacRepository;
  readonly userRepository: PostgresUserRepository;
  readonly sessionRepository: PostgresSessionRepository;
  readonly signingKeyRepository: PostgresSigningKeyRepository;
  readonly signingKeyService: SigningKeyService;
  readonly authorizationService: AuthorizationService;
  readonly loginWithPassword: LoginWithPasswordUseCase;
  readonly refresh: RefreshTokenUseCase;
  readonly logout: LogoutUseCase;
  readonly logoutAll: LogoutAllUseCase;
  readonly currentUser: CurrentUserUseCase;
  readonly inspectInvite: InspectInviteUseCase;
  readonly acceptInvite: AcceptInviteUseCase;
  readonly createInvite: CreateInviteUseCase;
  readonly manageShareLink: ManageShareLinkUseCase;
  readonly resolveShareLink: ResolveShareLinkUseCase;
  readonly manageAccessKeys: ManageAccessKeysUseCase;
  readonly authenticateAccessKey: AuthenticateAccessKeyUseCase;
  readonly manageMachinePairing: ManageMachinePairingUseCase;
  readonly pairMachine: PairMachineUseCase;
  readonly issueRunToken: IssueRunTokenUseCase;
  readonly runRevocations: RunRevocations;
  readonly screenTickets: ScreenTickets;
  readonly issueScreenCredential: IssueScreenCredentialUseCase;
  readonly issueBadge: IssueBadgeUseCase;
  readonly signBoxRequest: SignBoxRequestUseCase;
  close(): Promise<void>;
}

export interface AuthCoreOverrides {
  readonly pwnedPasswords?: PwnedPasswordsGateway;
  readonly deviceKeys?: DeviceKeyRepository;
  /** O relogio do processo: as suites que atravessam validades o movem. */
  readonly clock?: Clock;
}

export function composeAuthCore(env: RuntimeEnv, overrides: AuthCoreOverrides = {}): Promise<AuthCore> {
  const database = openAuthDatabase(env.databasePath);
  const clock = overrides.clock ?? new SystemClock();
  const secrets = new CryptoSecretGenerator();
  const passwordHasher = new ScryptPasswordHasher();
  const pwnedPasswords =
    overrides.pwnedPasswords ?? new HttpPwnedPasswordsGateway(env.passwordBlocklistTimeoutMs);
  const preparePassword = new PreparePassword(pwnedPasswords, passwordHasher);

  const deviceKeyRepository = overrides.deviceKeys ?? new PostgresDeviceKeyRepository(database);
  const authenticateDeviceKey = new AuthenticateDeviceKeyUseCase(deviceKeyRepository, clock);
  const inviteRepository = new PostgresInviteRepository(database);
  const rbacRepository = new PostgresRbacRepository(database);
  const userRepository = new PostgresUserRepository(database);
  const sessionRepository = new PostgresSessionRepository(
    database,
    env.issuer,
    env.audience,
  );
  const signingKeyRepository = new PostgresSigningKeyRepository(database);
  const signingKeyService = new SigningKeyService(
    signingKeyRepository,
    env.keyEncryptionKey,
    secrets,
  );
  const authorizationService = new AuthorizationService(
    sessionRepository,
    userRepository,
    rbacRepository,
  );

  const shareLinkRepository = new ShareLinkRepository(database);

  const loginRepository = new PostgresLoginRepository(database, env.issuer, env.audience);
  // Os contadores sao marcados com uma chave derivada: a que cifra as chaves de assinatura nao serve a mais nada (ADR 0083).
  const rateLimiter = new PostgresRateLimiter(database, deriveRateLimitKey(env.keyEncryptionKey));
  const accessKeyRepository = new AccessKeyRepository(database);
  const machinePairings = new MachinePairingRepository(database);
  const runRevocations = new RunRevocations(database, clock, SECURITY_POLICY.runTokenTtlSeconds, SECURITY_POLICY.runRevocationRetentionSeconds);

  // O hash de comparação é calculado uma única vez por processo: toda tentativa
  // paga exatamente um KDF.
  return passwordHasher.hash("timeline-auth-login-dummy").then((dummyHash) => {
    const credentials = new LoginCredentialChecker(passwordHasher, dummyHash);
    const loginWithPassword = new LoginWithPasswordUseCase(
      userRepository,
      credentials,
      rateLimiter,
      loginRepository,
      clock,
      secrets,
      env.limits,
      signingKeyService.signAccessToken,
    );

    return Object.freeze({
      env,
      database,
      clock,
      secrets,
      passwordHasher,
      pwnedPasswords,
      preparePassword,
      deviceKeyRepository,
      authenticateDeviceKey,
      inviteRepository,
      rbacRepository,
      userRepository,
      sessionRepository,
      signingKeyRepository,
      signingKeyService,
      authorizationService,
      loginWithPassword,
      refresh: new RefreshTokenUseCase(
        sessionRepository,
        signingKeyService.signAccessToken,
        clock,
        secrets,
        rateLimiter,
      ),
      logout: new LogoutUseCase(sessionRepository, clock),
      logoutAll: new LogoutAllUseCase(sessionRepository, clock),
      currentUser: new CurrentUserUseCase(authorizationService),
      inspectInvite: new InspectInviteUseCase(inviteRepository, clock, rateLimiter),
      acceptInvite: new AcceptInviteUseCase(inviteRepository, preparePassword, clock, rateLimiter),
      createInvite: new CreateInviteUseCase(
        inviteRepository,
        clock,
        secrets,
        env.webAppUrl,
      ),
      manageShareLink: new ManageShareLinkUseCase(authorizationService, shareLinkRepository, clock, secrets),
      resolveShareLink: new ResolveShareLinkUseCase(shareLinkRepository, rateLimiter, clock),
      manageAccessKeys: new ManageAccessKeysUseCase(authorizationService, accessKeyRepository, rateLimiter, clock, secrets),
      authenticateAccessKey: new AuthenticateAccessKeyUseCase(accessKeyRepository, rateLimiter, clock),
      manageMachinePairing: new ManageMachinePairingUseCase(authorizationService, machinePairings, clock),
      pairMachine: new PairMachineUseCase(machinePairings, rateLimiter, clock, secrets),
      issueRunToken: new IssueRunTokenUseCase(database, signingKeyService, clock, SECURITY_POLICY.runTokenTtlSeconds, runRevocations),
      runRevocations,
      screenTickets: new ScreenTickets(clock),
      issueScreenCredential: new IssueScreenCredentialUseCase(database, signingKeyService, clock),
      issueBadge: new IssueBadgeUseCase(database, signingKeyService, clock),
      signBoxRequest: new SignBoxRequestUseCase(database, signingKeyService, clock),
      close: () => database.close(),
    });
  });
}

export interface StartAuthOptions {
  /** 0 pede uma porta efêmera, como nos testes HTTP reais. */
  readonly port?: number;
  /** A porta interna, no lugar de `AUTH_INTERNAL_PORT` (0 pede uma efêmera). Em produção exige a identidade do worker. */
  readonly internalPort?: number;
  readonly host?: string;
  /** A suíte de startup desliga a garantia para observar o estado sem chave. */
  readonly ensureSigningKey?: boolean;
  readonly overrides?: AuthCoreOverrides;
  readonly logger?: AuthLogger;
  /** O prazo para receber o pedido inteiro (os testes encurtam). */
  readonly requestTimeoutMs?: number;
  /** De quanto em quanto tempo uma tela aberta confere a sessao (os testes encurtam). */
  readonly screenRecheckMs?: number;
  /** Rotas adicionais (as suítes registram sondas de contrato por aqui). */
  readonly routes?: readonly AuthRoute[];
}

export interface RunningAuth {
  readonly url: string;
  /** A porta interna (ADR 0061), quando ligada. */
  readonly internalUrl?: string;
  readonly core: AuthCore;
  readonly http: AuthHttpServer;
  /** O ciclo de vida do computador de cada pessoa (ADR 0064); nada sem o box-controller configurado. */
  readonly computers?: ComputerLifecycle;
  close(): Promise<void>;
}

/**
 * A ordem do processo é parte do contrato operacional: composição, servidor
 * com as rotas registradas, recifragem e garantia da chave de assinatura, listener de
 * upgrade, listen. O shutdown desfaz na ordem inversa.
 */
export async function startAuth(
  env: RuntimeEnv,
  options: StartAuthOptions = {},
): Promise<RunningAuth> {
  const core = await composeAuthCore(env, options.overrides);
  const logger = options.logger ?? new ConsoleAuthLogger();
  // O computador de cada pessoa (ADR 0057 e 0064): o que os gatilhos gravam junto com o usuario sai daqui para o box-controller.
  const computers = env.boxController
    ? new ComputerLifecycle({
        requests: new UserBoxRequestRepository(core.database),
        computers: new UserComputerRepository(core.database),
        controller: new HttpBoxControllerClient({ ...env.boxController, sign: (userId, operation) => core.signBoxRequest.execute(userId, operation) }),
        clock: core.clock,
        uses: new ComputerUseRepository(core.database),
        maxAwake: env.maxAwakeComputers,
        sleepAfterMs: env.computerSleepAfterMs,
        log: (message) => process.stderr.write(`${message}\n`),
      })
    : undefined;

  if (env.publicHostsWarning) {
    logger.error({ correlationId: "startup", status: 0, error: "public_hosts_not_configured", message: env.publicHostsWarning });
  }
  const http = createAuthHttpServer({
    dependencies: {
      ...core,
      computers: () => computers,
      proxy: {
        env: core.env,
        authorization: core.authorizationService,
        signingKeyService: core.signingKeyService,
        deviceKeyAuthenticator: core.authenticateDeviceKey,
        machinePairing: core.manageMachinePairing,
        accessKeys: core.authenticateAccessKey,
        shareLinks: core.resolveShareLink,
        badges: core.issueBadge,
        runRevocations: core.runRevocations,
        logger,
        screenCredential: (userId) => core.issueScreenCredential.execute(userId),
        clock: core.clock,
      },
    },
    logger,
    ...(options.requestTimeoutMs ? { requestTimeoutMs: options.requestTimeoutMs } : {}),
    // Em producao o auth nao se descreve a quem chega (#545).
    documentation: env.nodeEnv !== "production",
    ...(env.publicHosts ? { publicHosts: env.publicHosts } : {}),
    ...(env.trustedProxies ? { trustedProxies: env.trustedProxies } : {}),
    routes: options.routes,
  });
  const screenProxy = new ScreenUpgradeProxy({
    apiServiceUrl: env.apiServiceUrl,
    tickets: core.screenTickets,
    credential: (userId) => core.issueScreenCredential.execute(userId),
    badges: core.issueBadge,
    authorize: async ({ userId, sessionId }) => {
      await core.authorizationService.execute({ userId, sessionId, resource: "agent", action: "read" });
    },
    ...(options.screenRecheckMs ? { recheckMs: options.screenRecheckMs } : {}),
    acceptsHost: hostFilter(env.publicHosts),
    opened: (identity) => keepAwakeWhileOpen(() => computers, identity),
  });
  // A porta interna (ADR 0061 e ADR 0069). Em producao so sobe com a credencial de servico do worker configurada; em
  // desenvolvimento escuta so a maquina local.
  const workerIdentity = env.workerCredential;
  const fetchJwks = async (): Promise<unknown> => {
    if (!workerIdentity) throw new Error("identidade do worker nao configurada");
    const headers: Record<string, string> = {};
    if (workerIdentity.jwksTokenFile) {
      const token = (await readFile(workerIdentity.jwksTokenFile, "utf8")).trim();
      if (!token) throw new Error("token do JWKS vazio");
      headers.authorization = `Bearer ${token}`;
    }
    const response = await fetch(workerIdentity.jwksUrl, { headers, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`O JWKS respondeu ${response.status}.`);
    return response.json();
  };
  const workerCredential: WorkerCredentialVerifier | undefined = workerIdentity
    ? createWorkerCredentialVerifier({
        fetchJwks,
        issuer: workerIdentity.issuer,
        namespace: workerIdentity.namespace,
        serviceAccount: workerIdentity.serviceAccount,
        now: () => core.clock.now().getTime(),
      })
    : undefined;
  const requestedInternalPort = options.internalPort ?? env.internalPort;
  const internalPort = env.nodeEnv === "production" && !workerCredential ? undefined : requestedInternalPort;
  let internal: AuthInternalServer | undefined;
  let closed = false;

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await computers?.stop();
    screenProxy.detach(http.server);
    try {
      await internal?.close();
      await http.close();
    } finally {
      await core.close();
    }
  };

  try {
    // Antes de qualquer assinatura e do listen (`bootstrap/signing-key-binding.ts`, que diz quando este passo sai).
    await bindStoredSigningKeys(core.database, env.keyEncryptionKey);

    if (options.ensureSigningKey !== false) {
      await ensureSigningKeyActive(core.signingKeyService);
    }

    // O listener de upgrade é instalado antes do listen e removido no close,
    // sem depender de hooks de lifecycle de framework.
    screenProxy.attach(http.server);

    const url = await http.listen(options.port ?? env.port, options.host ?? env.host);
    let internalUrl: string | undefined;
    if (internalPort !== undefined) {
      internal = createAuthInternalServer({
        issueRunToken: core.issueRunToken,
        runRevocations: core.runRevocations,
        accessKeys: core.authenticateAccessKey,
        isAdmin: (userId) => core.authorizationService.isAdmin(userId),
        computers: () => computers,
        logger,
        ...(workerCredential ? { workerCredential } : {}),
      });
      internalUrl = await internal.listen(internalPort);
    }
    computers?.start();
    return { url, ...(internalUrl ? { internalUrl } : {}), core, http, close, ...(computers ? { computers } : {}) };
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }
}
