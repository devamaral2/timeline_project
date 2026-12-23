import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { startAuth, type AuthCore } from "../composition-root";
import { AccessDeniedError, AuthenticationFailedError, ConflictError, NotFoundError, RateLimitedError, RequiredDependencyUnavailableError, SemanticInputError } from "../common/errors";
import type { Clock } from "../common/clock";
import { RecordingAuthLogger } from "../common/logger";
import { getRuntimeEnv, type EnvSource } from "../config/env";
import type { PwnedPasswordsGateway } from "../auth-core/password/pwned-passwords.gateway";
import type { DeviceKeyRepository } from "../auth-core/persistence/postgres-device-key.repository";
import type { AuthRoute } from "../server/routes";

/** O segredo que os testes de redacao procuram na resposta. */
export const LEAK_PROBE = "leak-probe-9d3f";

/**
 * As sondas de contrato viajam como rotas declarativas, no mesmo servidor
 * Fastify das features. Elas existem só nos testes: nenhuma monta o processo de
 * produção, e nenhuma depende de framework para ler a request.
 */
function errorProbes(): AuthRoute[] {
  const raise = (kind: string): never => {
    switch (kind) {
      case "authentication": throw new AuthenticationFailedError(`unknown email ${LEAK_PROBE}`);
      case "access": throw new AccessDeniedError(`missing permission ${LEAK_PROBE}`);
      case "rate-limit": throw new RateLimitedError(42.3, `too many tries ${LEAK_PROBE}`);
      case "semantic": throw new SemanticInputError("password_compromised");
      case "conflict": throw new ConflictError("would_remove_last_admin");
      case "not-found": throw new NotFoundError(`no such user ${LEAK_PROBE}`);
      case "dependency": throw new RequiredDependencyUnavailableError(`provider down ${LEAK_PROBE}`);
      default: throw new Error(`unhandled failure ${LEAK_PROBE}`);
    }
  };

  return [
    {
      method: "GET",
      path: "/testing/request-context",
      handler: async (request) => request.authContext,
    },
    {
      method: "GET",
      path: "/testing/generic-rate-limit",
      handler: async () => {
        throw Object.assign(new Error("rate limited"), { statusCode: 429 });
      },
    },
    {
      // Uma rota por ramo do filtro. Cada erro carrega `LEAK_PROBE` no lugar
      // que nunca pode sair na resposta -- `internalReason`, `message` ou `cause`.
      method: "GET",
      path: "/testing/raise/:kind",
      handler: async (request) => raise((request.params as { kind: string }).kind),
    },
  ];
}

export interface TestApp {
  url: string;
  /** O grafo do processo, para os testes de startup acionarem a chave. */
  core: AuthCore;
  /** A porta interna (ADR 0061), quando o teste a pede. */
  internalUrl?: string;
  /** O socket do Fastify, usado pelos testes de upgrade e teardown. */
  server: Server;
  /** O registro real das rotas da porta publica, para a matriz de isolamento. */
  routes: readonly string[];
  logger: RecordingAuthLogger;
  close(): Promise<void>;
}

export interface TestAppOptions {
  /**
   * O gateway do HIBP e o unico provider que sai para a internet num teste.
   * Por isso ele e trocado por padrao: sem isso todo teste que aceita convite
   * ou troca senha bateria em api.pwnedpasswords.com. Quem precisa do caminho
   * de falha (503), ou do gateway real contra um servidor fake, passa o seu.
   */
  pwnedPasswords?: PwnedPasswordsGateway;
  /** Troca o repositorio de chaves de dispositivo, que iria ao Postgres. */
  deviceKeys?: DeviceKeyRepository;
  /**
   * Espelha o bootstrap real, que garante a chave ativa antes do listen. O
   * teste de startup desliga para observar o processo ainda sem chave.
   */
  ensureSigningKey?: boolean;
  /** Liga a porta interna (0 pede uma efêmera). */
  internalPort?: number;
  clock?: Clock;
  screenRecheckMs?: number;
}

function testEnv(overrides: EnvSource = {}) {
  return getRuntimeEnv({
    NODE_ENV: "test",
    // Um arquivo SQLite proprio por app de teste: o padrao (`.data/auth.sqlite`) e o banco de desenvolvimento.
    AUTH_DATABASE_PATH: join(mkdtempSync(join(tmpdir(), "auth-app-")), "auth.sqlite"),
    AUTH_WEB_APP_URL: "https://web.example.test",
    AUTH_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
    ...overrides,
  });
}

/**
 * Sobe o processo real do Auth numa porta efêmera. O logger do filtro guarda o
 * evento em memória em vez de imprimir, para não sujar a saída que o `test:ai`
 * promete manter limpa.
 */
export async function createTestApp(overrides: EnvSource = {}, options: TestAppOptions = {}): Promise<TestApp> {
  const logger = new RecordingAuthLogger();
  const runtime = await startAuth(testEnv(overrides), {
    port: 0,
    host: "127.0.0.1",
    ...(options.internalPort === undefined ? {} : { internalPort: options.internalPort }),
    ensureSigningKey: options.ensureSigningKey ?? false,
    ...(options.screenRecheckMs ? { screenRecheckMs: options.screenRecheckMs } : {}),
    overrides: {
      pwnedPasswords: options.pwnedPasswords ?? { isCompromised: async () => false },
      deviceKeys: options.deviceKeys,
      clock: options.clock,
    },
    logger,
    routes: errorProbes(),
  });

  return {
    url: runtime.url,
    internalUrl: runtime.internalUrl,
    core: runtime.core,
    server: runtime.http.server,
    routes: runtime.http.routes,
    logger,
    close: () => runtime.close(),
  };
}
