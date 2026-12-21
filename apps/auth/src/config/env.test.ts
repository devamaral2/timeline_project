import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { getDatabaseEnv, getPostgresCopyEnv, getRuntimeEnv, loadRootEnv, type EnvSource } from "./env";
import { findMonorepoRoot } from "./load-env";

const kek = randomBytes(32).toString("base64url");
const base = (overrides: EnvSource = {}): EnvSource => ({
  NODE_ENV: "test",
  AUTH_DATABASE_PATH: "/tmp/auth-env-test.sqlite",
  AUTH_WEB_APP_URL: "https://web.example.test",
  AUTH_KEY_ENCRYPTION_KEY: kek,
  AUTH_INTERNAL_SERVICE_KEY: "test-internal-service-key-32-bytes",
  ...overrides,
});

const temporaryDirectories: string[] = [];
afterEach(() => { for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true }); });

describe("auth environment", () => {
  it("prioritizes shell values over .env.local and .env.local over .env", () => {
    const directory = mkdtempSync(join(tmpdir(), "auth-env-"));
    temporaryDirectories.push(directory);
    writeFileSync(join(directory, ".env"), "AUTH_PORT=4000\nAUTH_DATABASE_URL=postgres://env\n");
    writeFileSync(join(directory, ".env.local"), "AUTH_PORT=4001\nAUTH_DATABASE_URL=postgres://local\n");
    const loaded = loadRootEnv(directory, { AUTH_PORT: "4002" });
    expect(loaded.AUTH_PORT).toBe("4002");
    expect(loaded.AUTH_DATABASE_URL).toBe("postgres://local");
  });

  it("finds root .env files when the auth process starts from apps/auth", () => {
    const root = mkdtempSync(join(tmpdir(), "auth-monorepo-"));
    temporaryDirectories.push(root);
    const authDirectory = join(root, "apps", "auth");
    mkdirSync(authDirectory, { recursive: true });
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages: []\n");
    writeFileSync(join(root, ".env"), "AUTH_DATABASE_URL=postgres://root\n");
    const originalCwd = process.cwd();
    try {
      process.chdir(authDirectory);
      expect(loadRootEnv(findMonorepoRoot(process.cwd()), {}).AUTH_DATABASE_URL).toBe("postgres://root");
    } finally { process.chdir(originalCwd); }
  });

  it("reads the box controller (ADR 0057) only as a pair: URL and a 32+ character token; half of it is no controller", () => {
    expect(getRuntimeEnv(base()).boxController).toBeUndefined();
    const token = "c".repeat(40);
    const env = getRuntimeEnv(base({ BOX_CONTROLLER_URL: "http://box-controller:3810", BOX_CONTROLLER_TOKEN: token }));
    expect(env.boxController?.url.href).toBe("http://box-controller:3810/");
    expect(env.boxController?.token).toBe(token);
    expect(getRuntimeEnv(base({ BOX_CONTROLLER_URL: "http://box-controller:3810" })).boxController).toBeUndefined();
    expect(getRuntimeEnv(base({ BOX_CONTROLLER_TOKEN: token })).boxController).toBeUndefined();
    expect(() => getRuntimeEnv(base({ BOX_CONTROLLER_URL: "http://x", BOX_CONTROLLER_TOKEN: "curto" }))).toThrow();
  });

  it("finds the app's MCP (ADR 0060): the address given, or the worktree port on the loopback", () => {
    expect(getRuntimeEnv(base()).mcpServiceUrl).toBe("http://127.0.0.1:3900");
    expect(getRuntimeEnv(base({ MCP_PORT: "3912" })).mcpServiceUrl).toBe("http://127.0.0.1:3912");
    // O que o Kubernetes injeta por causa do Service `mcp` nao e uma porta.
    expect(getRuntimeEnv(base({ MCP_PORT: "tcp://10.43.0.1:3003" })).mcpServiceUrl).toBe("http://127.0.0.1:3900");
    const url = "http://mcp.braid.svc.cluster.local:3003";
    expect(getRuntimeEnv(base({ MCP_PORT: "3912", MCP_SERVICE_URL: url })).mcpServiceUrl).toBe(url);
  });

  it("turns the internal port (ADR 0061) on only when asked, and in production only with the worker credential (ADR 0069)", () => {
    expect(getRuntimeEnv(base()).internalPort).toBeUndefined();
    expect(getRuntimeEnv(base({ AUTH_INTERNAL_PORT: "" })).internalPort).toBeUndefined();
    expect(getRuntimeEnv(base({ NODE_ENV: "development", AUTH_INTERNAL_PORT: "3700" })).internalPort).toBe(3700);
    expect(getRuntimeEnv(base({ NODE_ENV: "production", AUTH_INTERNAL_PORT: "3700" })).internalPort).toBeUndefined();
    const worker = {
      AUTH_WORKER_TOKEN_ISSUER: "https://kubernetes.default.svc.cluster.local",
      AUTH_WORKER_TOKEN_JWKS_URL: "https://kubernetes.default.svc.cluster.local/openid/v1/jwks",
      AUTH_KUBERNETES_TOKEN_FILE: "/var/run/braid/kube-token/token",
      AUTH_WORKER_NAMESPACE: "braid",
      AUTH_WORKER_SERVICE_ACCOUNT: "braid-worker",
    };
    const production = getRuntimeEnv(base({ NODE_ENV: "production", AUTH_INTERNAL_PORT: "3700", ...worker }));
    expect(production.internalPort).toBe(3700);
    expect(production.workerCredential).toEqual({
      issuer: "https://kubernetes.default.svc.cluster.local",
      jwksUrl: "https://kubernetes.default.svc.cluster.local/openid/v1/jwks",
      jwksTokenFile: "/var/run/braid/kube-token/token",
      namespace: "braid",
      serviceAccount: "braid-worker",
    });
  });

  it("refuses half of the worker credential configuration, naming the missing variables", () => {
    expect(() =>
      getRuntimeEnv(base({ AUTH_WORKER_TOKEN_ISSUER: "https://kubernetes.default.svc.cluster.local", AUTH_WORKER_NAMESPACE: "braid" })),
    ).toThrow(/AUTH_WORKER_TOKEN_JWKS_URL.*AUTH_WORKER_SERVICE_ACCOUNT/);
    expect(() => getRuntimeEnv(base({ AUTH_WORKER_TOKEN_JWKS_URL: "nao-e-url", AUTH_WORKER_TOKEN_ISSUER: "https://x", AUTH_WORKER_NAMESPACE: "braid", AUTH_WORKER_SERVICE_ACCOUNT: "w" }))).toThrow(
      /AUTH_WORKER_TOKEN_JWKS_URL/,
    );
  });

  it("reads the maximum of computers awake at once (ADR 0064), 3 by default, and names the variable when it is invalid", () => {
    expect(getRuntimeEnv(base()).maxAwakeComputers).toBe(3);
    expect(getRuntimeEnv(base({ AGENT_BOX_MAX_AWAKE: "7" })).maxAwakeComputers).toBe(7);
    for (const invalid of ["0", "-1", "2.5", "tres"]) expect(() => getRuntimeEnv(base({ AGENT_BOX_MAX_AWAKE: invalid }))).toThrow(/AGENT_BOX_MAX_AWAKE/);
    expect(getRuntimeEnv(base()).computerSleepAfterMs).toBe(30 * 60_000);
    expect(getRuntimeEnv(base({ AGENT_BOX_SLEEP_AFTER_MINUTES: "45" })).computerSleepAfterMs).toBe(45 * 60_000);
    expect(() => getRuntimeEnv(base({ AGENT_BOX_SLEEP_AFTER_MINUTES: "0" }))).toThrow(/AGENT_BOX_SLEEP_AFTER_MINUTES/);
  });

  it("uses password-login defaults without any MFA or SMTP configuration", () => {
    const env = getRuntimeEnv(base());
    expect(env.host).toBe("127.0.0.1");
    expect(env.port).toBe(3002);
    expect(env).not.toHaveProperty("otpProvider");
    expect(env).not.toHaveProperty("smtp");
    expect(env).not.toHaveProperty("mfaSuspended");
    expect(env.limits).toEqual({
      passwordEmail: { attempts: 5, windowSeconds: 900 },
      passwordIp: { attempts: 30, windowSeconds: 900 },
    });
  });

  it("signs and checks tokens with constants: no address and no variable changes the issuer or the audience", () => {
    for (const env of [getRuntimeEnv(base()), getRuntimeEnv(base({ AUTH_ISSUER: "https://x.test", AUTH_AUDIENCE: "x", AUTH_WEB_APP_URL: "http://localhost:3100" }))]) {
      expect(env.issuer).toBe("braid-auth");
      expect(env.audience).toBe("braid-api");
    }
  });

  it("accepts only a canonical 32-byte base64url KEK", () => {
    expect(() => getRuntimeEnv(base({ AUTH_KEY_ENCRYPTION_KEY: randomBytes(31).toString("base64url") }))).toThrow();
    expect(() => getRuntimeEnv(base({ AUTH_KEY_ENCRYPTION_KEY: `${kek}=` }))).toThrow();
    expect(getRuntimeEnv(base()).keyEncryptionKey).toEqual(Buffer.from(kek, "base64url"));
  });

  it("puts the SQLite file under the monorepo root unless told otherwise", () => {
    const root = resolve(__dirname, "../../../..");
    expect(getRuntimeEnv(base({ AUTH_DATABASE_PATH: "" })).databasePath).toBe(resolve(root, ".data/auth.sqlite"));
    expect(getRuntimeEnv(base({ AUTH_DATABASE_PATH: "/data/auth.sqlite" })).databasePath).toBe("/data/auth.sqlite");
    expect(getDatabaseEnv({ AUTH_DATABASE_PATH: "tmp/a.sqlite" })).toEqual({ databasePath: resolve(root, "tmp/a.sqlite") });
  });

  it("keeps the old PostgreSQL URL out of runtime configuration, for the one-off copy only", () => {
    const source = base({ AUTH_DATABASE_URL: "postgres://old" });
    expect(getRuntimeEnv(source)).not.toHaveProperty("databaseUrl");
    expect(getPostgresCopyEnv(source)).toEqual({ postgresUrl: "postgres://old" });
    expect(() => getPostgresCopyEnv(base())).toThrow();
  });
});
