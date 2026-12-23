import { createAuthPublicKeys, jwksFetcher, verifyAuthRunToken, type RunTokenDestination } from "@repo/runtime/auth-run-token";
import { randomBytes, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ScryptPasswordHasher } from "../../auth-core/password/scrypt-password-hasher";
import { PostgresSigningKeyRepository } from "../../auth-core/security/postgres-signing-key.repository";
import { SigningKeyService } from "../../auth-core/security/signing-key.service";
import { CryptoSecretGenerator } from "../../common/secret-generator";
import { ANONYMOUS_CONTEXT } from "../../common/request-context";
import { SECURITY_POLICY } from "../../config/security-policy";
import type { AuthDatabase } from "../../db/client";
import { AUTH_HTTP_OPERATIONS } from "../../http/http-contract.inventory";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../../testing/fake-http-server";
import { createAuthTestDatabase, type AuthTestDatabase } from "../../testing/sqlite-test-database";

/**
 * O token por execucao (ADR 0061) com o auth de verdade: a emissao pela porta interna, a conferencia pela chave publica do JWKS,
 * a separacao entre ele e o token de sessao, e o que a porta publica nao tem.
 */
describe("token por execucao no auth", () => {
  const PASSWORD = "Integration-password-42!";
  const kek = randomBytes(32).toString("base64url");
  let database: AuthTestDatabase;
  let db: AuthDatabase;
  let api: FakeHttpServer;
  let app: TestApp;

  const request = { runId: "run-1", projectId: "projeto-1", role: "researcher", destination: "app-mcp" } as const;

  async function createUser(status = "active"): Promise<{ id: string; email: string }> {
    const id = `user-${randomUUID()}`;
    const email = `${id}@example.test`;
    await db.query(
      "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ($1,$2,'Pessoa',$3,$4,strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
      [id, email, await new ScryptPasswordHasher().hash(PASSWORD), status],
    );
    return { id, email };
  }

  const setStatus = (userId: string, status: string) => db.query("UPDATE users SET status = $2 WHERE id = $1", [userId, status]);

  const ask = (userId: string, body: object = {}) =>
    fetch(`${app.internalUrl}/internal/run-tokens`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, ...request, ...body }),
    });

  async function issue(userId: string, body: object = {}): Promise<string> {
    const response = await ask(userId, body);
    expect(response.status).toBe(200);
    return ((await response.json()) as { token: string }).token;
  }

  let clock = 0;
  const verifier = () => {
    const keys = createAuthPublicKeys({ fetchJwks: jwksFetcher(`${app.url}/.well-known/jwks.json`), now: () => clock });
    return (token: string, destination: RunTokenDestination = "app-mcp") => verifyAuthRunToken(token, { keys, destination });
  };

  async function login(email: string): Promise<string> {
    const response = await fetch(`${app.url}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { accessToken: string }).accessToken;
  }

  beforeAll(async () => {
    database = await createAuthTestDatabase();
    db = database.open();
    api = await startFakeHttpServer(() => ({ status: 200, body: "{}" }));
    app = await createTestApp(
      { AUTH_DATABASE_PATH: database.path, AUTH_KEY_ENCRYPTION_KEY: kek, API_SERVICE_URL: api.url },
      { ensureSigningKey: true, internalPort: 0 },
    );
  });

  afterAll(async () => {
    await app?.close();
    await api?.close();
    await database?.close();
  });

  it("emite para a pessoa ativa um token que a chave publica confere, curto e diferente a cada pedido", async () => {
    const user = await createUser();
    const response = await ask(user.id);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { token, expiresIn } = (await response.json()) as { token: string; expiresIn: number };
    expect(expiresIn).toBe(SECURITY_POLICY.runTokenTtlSeconds);
    await expect(verifier()(token)).resolves.toMatchObject({
      userId: user.id,
      runId: "run-1",
      projectId: "projeto-1",
      role: "researcher",
      destination: "app-mcp",
    });
    await expect(verifier()(token, "computer")).resolves.toBeUndefined();
    await expect(issue(user.id)).resolves.not.toBe(token);
    // O token nao fica no banco (nem na auditoria) e nao sai no log.
    const audit = await db.query("SELECT * FROM audit_log");
    expect(JSON.stringify(audit.rows)).not.toContain(token);
    expect(JSON.stringify(app.logger.records)).not.toContain(token);
  });

  it("vale menos que o tempo em que uma chave aposentada continua publicada, e nao muda a sessao", () => {
    expect(SECURITY_POLICY.runTokenTtlSeconds).toBeLessThan(SECURITY_POLICY.signingKeyRetireDelaySeconds);
    expect(SECURITY_POLICY.accessTokenTtlSeconds).toBe(900);
  });

  it.each(["suspended", "disabled", "pending_invite"])("recusa a pessoa %s com o motivo proprio, na emissao e na renovacao", async (status) => {
    const user = await createUser();
    await issue(user.id);
    await setStatus(user.id, status);

    const response = await ask(user.id);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ code: "user_inactive" });
  });

  it("recusa quem nao existe e o pedido fora do formato", async () => {
    const user = await createUser();

    expect((await ask("ninguem")).status).toBe(403);
    for (const wrong of [{ destination: "api" }, { role: "admin" }, { runId: "" }, { extra: 1 }, { projectId: undefined }]) {
      expect((await ask(user.id, wrong)).status).toBe(400);
    }
    const text = await fetch(`${app.internalUrl}/internal/run-tokens`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ userId: user.id, ...request }),
    });
    expect(text.ok).toBe(false);
  });

  it("so atende quem chama por um nome desta maquina", async () => {
    const user = await createUser();
    const withHost = (host: string) =>
      new Promise<number>((resolve, reject) => {
        const call = httpRequest(
          `${app.internalUrl}/internal/run-tokens`,
          { method: "POST", headers: { host, "content-type": "application/json" } },
          (response) => {
            response.resume();
            resolve(response.statusCode ?? 0);
          },
        );
        call.on("error", reject);
        call.end(JSON.stringify({ userId: user.id, ...request }));
      });

    await expect(withHost("atacante.example.test")).resolves.toBe(403);
    await expect(withHost("auth.minha-worktree.localhost:8080")).resolves.toBe(403);
    await expect(withHost("localhost:1234")).resolves.toBe(200);
  });

  it("a emissao responde 404 na porta publica, e a porta interna nao serve mais nada", async () => {
    const user = await createUser();
    const bearer = await login(user.email);
    for (const headers of [{}, { authorization: `Bearer ${bearer}` }]) {
      const response = await fetch(`${app.url}/internal/run-tokens`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ userId: user.id, ...request }),
      });
      expect(response.status).toBe(404);
    }
    for (const path of ["/health/live", "/auth/me", "/.well-known/jwks.json", "/api/tasks"]) {
      expect((await fetch(`${app.internalUrl}${path}`)).status).toBe(404);
    }
  });

  it("em producao a porta interna nao sobe", async () => {
    const production = await createTestApp(
      { NODE_ENV: "production", AUTH_INTERNAL_PORT: "3799" },
      { internalPort: 0 },
    );
    try {
      expect(production.internalUrl).toBeUndefined();
    } finally {
      await production.close();
    }
  });

  it("a recusa do token de uma execucao que acabou sobrevive a um reinicio do auth", async () => {
    const user = await createUser();
    const token = await issue(user.id, { runId: "run-acabada" });
    const write = (base: string) =>
      fetch(`${base}/api/tasks`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": "run-acabada:call-1" },
        body: "{}",
      });
    await db.query("INSERT INTO user_roles (user_id, role_key) VALUES ($1, 'member')", [user.id]);
    expect((await write(app.url)).status).toBe(200);
    const stopped = await fetch(`${app.internalUrl}/internal/run-tokens/revoke`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: user.id, runId: "run-acabada", resumable: false }),
    });
    expect(stopped.status).toBe(204);

    await app.close();
    app = await createTestApp(
      { AUTH_DATABASE_PATH: database.path, AUTH_KEY_ENCRYPTION_KEY: kek, API_SERVICE_URL: api.url },
      { ensureSigningKey: true, internalPort: 0 },
    );

    expect((await write(app.url)).status).toBe(401);
  });

  it("o token de sessao nao vale como token de execucao", async () => {
    const user = await createUser();
    const bearer = await login(user.email);

    for (const destination of ["app-mcp", "computer"] as const) {
      await expect(verifier()(bearer, destination)).resolves.toBeUndefined();
    }
  });

  it.each([
    // O do computador nao abre nenhuma rota; o do MCP do app, so o `/mcp` e a lista fechada de `/api` (`run-token-gateway.test.ts`).
    ["computer", () => true],
    ["app-mcp", (path: string) => path !== "/mcp" && path !== "/api/*"],
  ] as const)("o token de execucao (%s) nao vale como sessao no auth", async (destination, refused) => {
    const user = await createUser();
    const token = await issue(user.id, { destination });
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const protectedOperations = AUTH_HTTP_OPERATIONS.filter((operation) => operation.authentication !== "none" && refused(operation.path));
    const paths = protectedOperations.flatMap((operation) => {
      const methods = operation.method === "ALL" ? ["GET", "POST", "PATCH", "DELETE"] : [operation.method];
      const concrete =
        operation.path === "/api/*"
          ? ["/api/tasks", "/api/ai/agent-runs", "/api/requests", "/api/tasks/daily-reading", "/api/requests/local/x"]
          : operation.path === "/api/transcription-worker/*"
            ? ["/api/transcription-worker/claim", "/api/transcription-worker/deliver"]
            : [operation.path];
      return [...concrete, ...(operation.path === "/api/*" ? ["/api/deploy-report/runs/r/steps/s/log"] : [])].flatMap((path) =>
        methods.map((method) => ({ method, path })),
      );
    });
    expect(paths.length).toBeGreaterThan(15);
    const forwarded = api.requests.length;

    for (const { method, path } of paths) {
      const response = await fetch(`${app.url}${path}`, { method, headers, ...(method === "GET" ? {} : { body: "{}" }) });
      expect(`${method} ${path} ${response.status}`).toBe(`${method} ${path} 401`);
    }
    const refreshed = await fetch(`${app.url}/auth/token/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken: token }),
    });
    expect([400, 401]).toContain(refreshed.status);
    expect(api.requests.length).toBe(forwarded);
  });

  it("depois de trocar a chave de assinatura, o token ja emitido vale ate vencer e o novo e aceito sem reiniciar ninguem", async () => {
    const user = await createUser();
    const verify = verifier();
    const before = await issue(user.id);
    await expect(verify(before)).resolves.toBeDefined();

    // Outro processo troca a chave, como o `rotate-signing-key`.
    const other = database.open();
    await new SigningKeyService(new PostgresSigningKeyRepository(other), Buffer.from(kek, "base64url"), new CryptoSecretGenerator()).rotate(
      new Date(),
      {
        correlationId: "test",
        actorUserId: null,
        action: "key.rotated",
        targetType: "signing_key",
        targetId: null,
        result: "succeeded",
        reason: null,
        metadata: {},
        context: ANONYMOUS_CONTEXT,
        occurredAt: new Date(),
      },
    );
    const after = await issue(user.id);
    const kidOf = (token: string) => (JSON.parse(Buffer.from(token.split(".")[0] as string, "base64url").toString()) as { kid: string }).kid;
    expect(kidOf(after)).not.toBe(kidOf(before));

    clock += 60_000;
    await expect(verify(after)).resolves.toMatchObject({ userId: user.id });
    await expect(verify(before)).resolves.toMatchObject({ userId: user.id });
    // Um conferidor que sobe agora ainda acha a chave aposentada publicada.
    await expect(verifier()(before)).resolves.toBeDefined();
  });
});
