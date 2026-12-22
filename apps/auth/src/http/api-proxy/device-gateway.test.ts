import { request as httpRequest } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANONYMOUS_CONTEXT } from "../../common/request-context";
import { CryptoSecretGenerator } from "../../common/secret-generator";
import { IssueDeviceKeyUseCase } from "../../features/device-keys/usecases/issue-device-key.usecase";
import { RevokeDeviceKeyUseCase } from "../../features/device-keys/usecases/revoke-device-key.usecase";
import { InMemoryDeviceKeyRepository } from "../../testing/in-memory-device-key.repository";
import { forwardedBadge } from "../../testing/badges";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../../testing/fake-http-server";

const WORKER_ROUTE = "/api/transcription-worker/next";
const DEPLOY_ROUTE = "/api/deploy-report/runs/run-1";

describe("device key at the gateway", () => {
  let upstream: FakeHttpServer;
  let app: TestApp;
  let keys: InMemoryDeviceKeyRepository;
  let issued: { keyId: string; key: string };
  let issueDeploy: () => Promise<{ keyId: string; key: string }>;
  let revoke: RevokeDeviceKeyUseCase;

  beforeEach(async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    keys = new InMemoryDeviceKeyRepository();
    const users = {
      findByEmail: async () => ({ id: "user-1", email: "dono@example.test", name: "Dono", passwordHash: null, status: "active" as const, createdAt: new Date(), updatedAt: new Date() }),
    };
    const clock = { now: () => new Date() };
    issued = await new IssueDeviceKeyUseCase(users, keys, clock, new CryptoSecretGenerator())
      .execute({ email: "dono@example.test", label: "pc", context: ANONYMOUS_CONTEXT });
    revoke = new RevokeDeviceKeyUseCase(keys, clock);
    issueDeploy = () => new IssueDeviceKeyUseCase(users, keys, clock, new CryptoSecretGenerator())
      .execute({ email: "dono@example.test", label: "pipeline", permission: "deploy:report", context: ANONYMOUS_CONTEXT });
    app = await createTestApp({ API_SERVICE_URL: upstream.url }, { deviceKeys: keys, ensureSigningKey: true });
  });

  afterEach(async () => {
    await app.close();
    await upstream.close();
  });

  const call = (path: string, key?: string, headers: Record<string, string> = {}) =>
    fetch(`${app.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
      body: "{}",
    });

  it("forwards a valid key to the worker route with the owner identity and only the transcription permission", async () => {
    const response = await call(WORKER_ROUTE, issued.key);

    expect(response.status).toBe(200);
    expect(upstream.requests).toHaveLength(1);
    const headers = upstream.requests[0]?.headers;
    expect(upstream.requests[0]).toMatchObject({ method: "POST", path: WORKER_ROUTE });
    expect(await forwardedBadge(upstream.requests[0], app.core.signingKeyService)).toMatchObject({
      userId: "user-1",
      credential: "device-key",
      permission: "transcription:work",
      sessionId: undefined,
      admin: false,
    });
    expect(headers?.["x-auth-user-id"]).toBeUndefined();
    expect(headers?.authorization).toBeUndefined();
  });

  it("does not let the caller inject identity headers of its own", async () => {
    await call(WORKER_ROUTE, issued.key, { "x-auth-user-id": "intruder", "x-auth-session-id": "fake", "x-auth-permissions": "other" });

    const headers = upstream.requests[0]?.headers;
    expect(await forwardedBadge(upstream.requests[0], app.core.signingKeyService)).toMatchObject({ userId: "user-1", sessionId: undefined, permission: "transcription:work" });
    for (const name of ["x-auth-user-id", "x-auth-session-id", "x-auth-permissions"]) expect(headers?.[name], name).toBeUndefined();
  });

  it("refuses a revoked key without reaching the API", async () => {
    await revoke.execute({ keyId: issued.keyId, context: ANONYMOUS_CONTEXT });

    expect((await call(WORKER_ROUTE, issued.key)).status).toBe(401);
    expect(upstream.requests).toHaveLength(0);
  });

  it("refuses an unknown key and a missing credential without reaching the API", async () => {
    expect((await call(WORKER_ROUTE, "bdk_desconhecida")).status).toBe(401);
    expect((await call(WORKER_ROUTE)).status).toBe(401);
    expect(upstream.requests).toHaveLength(0);
  });

  it("refuses a regular session token on the worker route", async () => {
    expect((await call(WORKER_ROUTE, "eyJhbGciOiJFUzI1NiIsImtpZCI6ImsifQ.e30.sig")).status).toBe(401);
    expect(upstream.requests).toHaveLength(0);
  });

  it.each(["/api/tasks", "/api/artifacts", "/api/requests", "/api/ai/chat", "/api/tasks/daily-reading"])(
    "never accepts the key on the existing route %s",
    async (path) => {
      const response = await call(path, issued.key);

      expect(response.status).toBe(401);
      expect(upstream.requests).toHaveLength(0);
    },
  );

  it("never accepts the key on the auth routes", async () => {
    expect((await call("/auth/logout-all", issued.key)).status).toBe(401);
    expect((await fetch(`${app.url}/auth/me`, { headers: { authorization: `Bearer ${issued.key}` } })).status).toBe(401);
  });

  describe("a chave do relato de deploy", () => {
    const put = (path: string, key: string) =>
      fetch(`${app.url}${path}`, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: "{}" });

    it("chega à rota do relato com o dono e só a permissão de deploy", async () => {
      const deploy = await issueDeploy();

      const response = await put(DEPLOY_ROUTE, deploy.key);

      expect(response.status).toBe(200);
      expect(upstream.requests[0]).toMatchObject({ method: "PUT", path: DEPLOY_ROUTE });
      const headers = upstream.requests[0]?.headers;
      expect(await forwardedBadge(upstream.requests[0], app.core.signingKeyService)).toMatchObject({ userId: "user-1", credential: "device-key", permission: "deploy:report" });
      expect(headers?.authorization).toBeUndefined();
    });

    it("chega ao pedaço de log da etapa com a mesma permissão, e a chave de transcrição não o abre", async () => {
      const deploy = await issueDeploy();
      const logRoute = "/api/deploy-report/runs/run-1/steps/unit/log";

      expect((await put(logRoute, deploy.key)).status).toBe(200);
      expect((await put(logRoute, issued.key)).status).toBe(403);
      expect(upstream.requests).toHaveLength(1);
      expect(upstream.requests[0]).toMatchObject({ method: "PUT", path: logRoute });
      expect(await forwardedBadge(upstream.requests[0], app.core.signingKeyService)).toMatchObject({ permission: "deploy:report" });
    });

    it("não abre o serviço local de transcrição, e a chave de transcrição não abre o relato", async () => {
      const deploy = await issueDeploy();

      expect((await call(WORKER_ROUTE, deploy.key)).status).toBe(403);
      expect((await put(DEPLOY_ROUTE, issued.key)).status).toBe(403);
      expect(upstream.requests).toHaveLength(0);
    });

    it("não abre as rotas de sessão", async () => {
      const deploy = await issueDeploy();

      for (const path of ["/api/tasks", "/api/tasks/t1/deploy", "/api/artifacts", "/api/requests"]) {
        expect((await call(path, deploy.key)).status, path).toBe(401);
      }
      expect(upstream.requests).toHaveLength(0);
    });

    it("não passa para a rota do outro pelo caminho com `..`: o caminho com segmento de ponto é recusado com 400", async () => {
      const deploy = await issueDeploy();
      const target = new URL(app.url);

      const status = await new Promise<number>((resolve, reject) => {
        const req = httpRequest(
          { host: target.hostname, port: target.port, method: "POST", path: "/api/deploy-report/../transcription-worker/next",
            headers: { authorization: `Bearer ${deploy.key}`, "content-type": "application/json" } },
          (res) => { res.resume(); resolve(res.statusCode ?? 0); },
        );
        req.on("error", reject);
        req.end("{}");
      });

      expect(status).toBe(400);
      expect(upstream.requests).toHaveLength(0);
    });
  });
});
