import type { BlockList } from "node:net";
import { resolve } from "node:path";
import { z } from "zod";
import { trustedProxiesOf } from "../common/client-address";
import { publicHostsOf } from "../common/public-hosts";

export { loadRootEnv } from "./load-env";

export type EnvSource = Readonly<Record<string, string | undefined>>;

/**
 * O emissor e o publico do token de acesso: iguais em todos os ambientes e sem relacao com endereco. Trocar um deles
 * recusa os tokens de acesso em circulacao; a sessao continua, porque a renovacao e conferida no banco.
 */
export const ACCESS_TOKEN_ISSUER = "braid-auth";
export const ACCESS_TOKEN_AUDIENCE = "braid-api";

export interface RuntimeEnv {
  nodeEnv: "development" | "test" | "production";
  host: string;
  port: number;
  /**
   * A porta interna, a da emissao do token por execucao (ADR 0061 e ADR 0069). Em desenvolvimento escuta so em 127.0.0.1 e vale a
   * maquina local; em producao so sobe com a identidade do worker configurada e exige a credencial dele.
   */
  internalPort?: number;
  /**
   * A conferencia da credencial de conta de servico do Kubernetes (ADR 0069). Em producao vem do manifesto; em desenvolvimento
   * fica ausente e vale o chamador local.
   */
  workerCredential?: {
    issuer: string;
    jwksUrl: string;
    /** O arquivo do token da conta de servico do proprio auth, para ler o JWKS publico do cluster (ADR 0069). */
    jwksTokenFile?: string;
    namespace: string;
    serviceAccount: string;
  };
  /** O arquivo SQLite do auth (ADR 0025). */
  databasePath: string;
  issuer: string;
  audience: string;
  webAppUrl: URL;
  /**
   * `AUTH_TRUSTED_PROXIES`: de quem o auth aceita o endereco de quem chamou (ADR 0083). Sem valor, vale sempre o endereco
   * do socket.
   */
  trustedProxies?: BlockList;
  /**
   * Os nomes publicos por que o auth responde em producao (`AUTH_PUBLIC_HOSTS`, ADR 0083). Ausente, qualquer `Host` vale:
   * e o que acontece fora de producao.
   */
  publicHosts?: readonly string[];
  /** O que o processo registra ao subir quando a lista de producao faltou. */
  publicHostsWarning?: string;
  apiServiceUrl: string;
  /** O `apps/mcp`, para onde o `/mcp` publico vai depois de a chave de acesso ser conferida (ADR 0060). */
  mcpServiceUrl: string;
  keyEncryptionKey: Buffer;
  /**
   * O apps/box-controller (ADR 0057): o auth lhe entrega o pedido do box de cada usuario novo, assinado por ele. Sem o endereco os
   * pedidos ficam guardados em `user_box_requests` e `user_computers` e saem quando ele for configurado.
   */
  boxController?: { url: URL };
  /** `AGENT_BOX_MAX_AWAKE`: quantos computadores podem estar ligados ao mesmo tempo (ADR 0064). */
  maxAwakeComputers: number;
  /** `AGENT_BOX_SLEEP_AFTER_MINUTES`: quanto um computador fica ligado sem execucao nem tela aberta (ADR 0064). */
  computerSleepAfterMs: number;
  passwordBlocklistTimeoutMs: number;
  limits: {
    passwordEmail: { attempts: number; windowSeconds: number };
    passwordIp: { attempts: number; windowSeconds: number };
  };
}

const runtimeKeys = [
  "NODE_ENV", "AUTH_PORT", "AUTH_HOST", "AUTH_INTERNAL_PORT", "AUTH_DATABASE_PATH",
  "AUTH_WEB_APP_URL", "AUTH_KEY_ENCRYPTION_KEY", "AUTH_TRUSTED_PROXIES",
  "AUTH_PUBLIC_HOSTS",
  "API_SERVICE_URL", "MCP_SERVICE_URL",
  "BOX_CONTROLLER_URL", "AGENT_BOX_MAX_AWAKE", "AGENT_BOX_SLEEP_AFTER_MINUTES",
  "AUTH_WORKER_TOKEN_ISSUER", "AUTH_WORKER_TOKEN_JWKS_URL", "AUTH_KUBERNETES_TOKEN_FILE", "AUTH_WORKER_NAMESPACE", "AUTH_WORKER_SERVICE_ACCOUNT",
  "AUTH_PASSWORD_BLOCKLIST_TIMEOUT_MS", "AUTH_PASSWORD_EMAIL_LIMIT", "AUTH_PASSWORD_IP_LIMIT",
  "AUTH_PASSWORD_WINDOW_SECONDS",
] as const;

const positiveInteger = z.coerce.number().int().positive();
const nonEmpty = z.string().trim().min(1);

const runtimeSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  AUTH_PORT: positiveInteger.default(3002),
  AUTH_HOST: nonEmpty.default("127.0.0.1"),
  AUTH_INTERNAL_PORT: positiveInteger.optional(),
  AUTH_DATABASE_PATH: nonEmpty.optional(),
  AUTH_WEB_APP_URL: nonEmpty,
  AUTH_KEY_ENCRYPTION_KEY: nonEmpty,
  AUTH_TRUSTED_PROXIES: nonEmpty.optional(),
  AUTH_PUBLIC_HOSTS: nonEmpty.optional(),
  API_SERVICE_URL: nonEmpty.default("http://127.0.0.1:3001"),
  MCP_SERVICE_URL: nonEmpty.optional(),
  BOX_CONTROLLER_URL: nonEmpty.optional(),
  AGENT_BOX_MAX_AWAKE: positiveInteger.default(3),
  AGENT_BOX_SLEEP_AFTER_MINUTES: positiveInteger.default(30),
  AUTH_WORKER_TOKEN_ISSUER: nonEmpty.optional(),
  AUTH_WORKER_TOKEN_JWKS_URL: nonEmpty.optional(),
  AUTH_KUBERNETES_TOKEN_FILE: nonEmpty.optional(),
  AUTH_WORKER_NAMESPACE: nonEmpty.optional(),
  AUTH_WORKER_SERVICE_ACCOUNT: nonEmpty.optional(),
  AUTH_PASSWORD_BLOCKLIST_TIMEOUT_MS: positiveInteger.default(2000),
  AUTH_PASSWORD_EMAIL_LIMIT: positiveInteger.default(5),
  AUTH_PASSWORD_IP_LIMIT: positiveInteger.default(30),
  AUTH_PASSWORD_WINDOW_SECONDS: positiveInteger.default(900),
}).strict();

function selected(source: EnvSource, keys: readonly string[]): Record<string, string | undefined> {
  return Object.fromEntries(keys.map((key) => [key, source[key] || undefined]));
}

function parseUrl(value: string, name: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute URL`);
  }
}

function parseIssuer(value: string, name: string): string {
  try {
    return new URL(value).href.replace(/\/$/, "");
  } catch {
    throw new Error(`${name} must be an absolute URL`);
  }
}

function parseCanonicalKey(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new Error("AUTH_KEY_ENCRYPTION_KEY must be canonical 32-byte base64url");
  }
  const key = Buffer.from(value, "base64url");
  if (key.length !== 32 || key.toString("base64url") !== value) {
    throw new Error("AUTH_KEY_ENCRYPTION_KEY must be canonical 32-byte base64url");
  }
  return key;
}

export function getRuntimeEnv(source: EnvSource): RuntimeEnv {
  const raw = runtimeSchema.parse({
    ...selected(source, runtimeKeys),
    API_SERVICE_URL: source.API_SERVICE_URL,
  });
  const keyEncryptionKey = parseCanonicalKey(raw.AUTH_KEY_ENCRYPTION_KEY);
  // Sem o endereco do controlador o auth sobe sem entregar os pedidos, que ficam guardados.
  const boxController = raw.BOX_CONTROLLER_URL
    ? Object.freeze({ url: parseUrl(raw.BOX_CONTROLLER_URL, "BOX_CONTROLLER_URL") })
    : undefined;
  const limits = Object.freeze({
    passwordEmail: Object.freeze({ attempts: raw.AUTH_PASSWORD_EMAIL_LIMIT, windowSeconds: raw.AUTH_PASSWORD_WINDOW_SECONDS }),
    passwordIp: Object.freeze({ attempts: raw.AUTH_PASSWORD_IP_LIMIT, windowSeconds: raw.AUTH_PASSWORD_WINDOW_SECONDS }),
  });
  const workerNames = ["AUTH_WORKER_TOKEN_ISSUER", "AUTH_WORKER_TOKEN_JWKS_URL", "AUTH_WORKER_NAMESPACE", "AUTH_WORKER_SERVICE_ACCOUNT"] as const;
  const givenWorker = workerNames.filter((name) => raw[name] !== undefined);
  if (givenWorker.length > 0 && givenWorker.length < workerNames.length) {
    throw new Error(`configuração da identidade do worker incompleta: configure junto ${workerNames.filter((name) => !raw[name]).join(", ")}`);
  }
  const workerCredential =
    givenWorker.length === workerNames.length
      ? Object.freeze({
          issuer: parseIssuer(raw.AUTH_WORKER_TOKEN_ISSUER as string, "AUTH_WORKER_TOKEN_ISSUER"),
          jwksUrl: parseUrl(raw.AUTH_WORKER_TOKEN_JWKS_URL as string, "AUTH_WORKER_TOKEN_JWKS_URL").href,
          ...(raw.AUTH_KUBERNETES_TOKEN_FILE ? { jwksTokenFile: raw.AUTH_KUBERNETES_TOKEN_FILE } : {}),
          namespace: raw.AUTH_WORKER_NAMESPACE as string,
          serviceAccount: raw.AUTH_WORKER_SERVICE_ACCOUNT as string,
        })
      : undefined;
  // Em producao a porta interna so sobe com a identidade do worker; sem ela, a porta fica fora mesmo que o ambiente a peca.
  const internalPort = raw.AUTH_INTERNAL_PORT && (raw.NODE_ENV !== "production" || workerCredential) ? raw.AUTH_INTERNAL_PORT : undefined;

  const webAppUrl = parseUrl(raw.AUTH_WEB_APP_URL, "AUTH_WEB_APP_URL");
  const hosts = raw.NODE_ENV === "production" ? publicHostsOf(raw.AUTH_PUBLIC_HOSTS, webAppUrl) : {};

  return Object.freeze({
    nodeEnv: raw.NODE_ENV,
    host: raw.AUTH_HOST,
    port: raw.AUTH_PORT,
    ...(internalPort ? { internalPort } : {}),
    ...(workerCredential ? { workerCredential } : {}),
    databasePath: databasePathOf(raw.AUTH_DATABASE_PATH),
    issuer: ACCESS_TOKEN_ISSUER,
    audience: ACCESS_TOKEN_AUDIENCE,
    webAppUrl,
    ...(hosts.publicHosts ? { publicHosts: Object.freeze(hosts.publicHosts) } : {}),
    ...(hosts.warning ? { publicHostsWarning: hosts.warning } : {}),
    apiServiceUrl: raw.API_SERVICE_URL,
    mcpServiceUrl: raw.MCP_SERVICE_URL ?? localMcpUrl(source.MCP_PORT),
    keyEncryptionKey,
    ...(raw.AUTH_TRUSTED_PROXIES ? { trustedProxies: trustedProxiesOf(raw.AUTH_TRUSTED_PROXIES) } : {}),
    ...(boxController ? { boxController } : {}),
    maxAwakeComputers: raw.AGENT_BOX_MAX_AWAKE,
    computerSleepAfterMs: raw.AGENT_BOX_SLEEP_AFTER_MINUTES * 60_000,
    passwordBlocklistTimeoutMs: raw.AUTH_PASSWORD_BLOCKLIST_TIMEOUT_MS,
    limits,
  });
}

/**
 * Sem `MCP_SERVICE_URL` (desenvolvimento), o MCP esta no loopback, na porta da worktree (`MCP_PORT`) ou na primeira da faixa.
 * So numero vale: no cluster o Kubernetes injeta `MCP_PORT=tcp://...` por causa do Service `mcp`.
 */
function localMcpUrl(port: string | undefined): string {
  return `http://127.0.0.1:${/^\d+$/.test(port ?? "") ? port : "3900"}`;
}

/** A raiz do monorepo, a partir de `src/config` ou de `dist/config`. */
const MONOREPO_ROOT = resolve(__dirname, "../../../..");

/** Sem valor, `.data/auth.sqlite` na raiz do monorepo: cada worktree tem o seu. Caminho relativo parte da raiz. */
function databasePathOf(value: string | undefined): string {
  return resolve(MONOREPO_ROOT, value || ".data/auth.sqlite");
}

/** So o arquivo do banco: o que `db:migrate` precisa, sem o resto do ambiente de execucao. */
export function getDatabaseEnv(source: EnvSource): { databasePath: string } {
  return Object.freeze({ databasePath: databasePathOf(source.AUTH_DATABASE_PATH?.trim()) });
}

/**
 * A copia unica dos dados do Postgres para o SQLite (`db:copy-from-postgres`) le do banco antigo por esta URL.
 * Depois da virada, nada mais usa o Postgres.
 */
export function getPostgresCopyEnv(source: EnvSource): { postgresUrl: string } {
  const postgresUrl = source.AUTH_DATABASE_URL?.trim();
  if (!postgresUrl) throw new Error("AUTH_DATABASE_URL (the old PostgreSQL database) is required to copy the auth data");
  return Object.freeze({ postgresUrl });
}
